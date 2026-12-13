# Performance and capacity audit (phase 1: measure, do not change)

Date: 2026-12-13. Scope: frontend bundle and load, backend queries and per-request cost, realtime server, and a first capacity
estimate. **No application code was changed.** Everything here was measured on a sandbox (4 vCPU, Node 22, PostgreSQL 16 on
loopback) by the scripts in [`loadtest/`](../loadtest/README.md); numbers from other hardware will differ, so read them as
relative and as a baseline to re-run, not as a promise for production.

## What was and was not measured

| Measured | Where |
|---|---|
| Production build size, bundle composition | local `vite build` |
| Lighthouse (landing page, mobile and desktop profiles) | local Chromium against the built `dist`, once served by Express, once by a gzip static server as a stand-in for Vercel's CDN |
| Scroll main-thread cost of the landing page | headless Chromium, software rendering (no GPU), 4x CPU throttle for the mobile run |
| Query plans, statements per request | local PostgreSQL with a seeded dataset |
| HTTP throughput and latency, sign-in rate | local backend pinned to 1 core, local PostgreSQL |
| Realtime fan-out, memory, convergence | local backend pinned to 1 core, local PostgreSQL |

| **Not** measured | Why |
|---|---|
| The deployed site (`codemon-ivory.vercel.app`) | The audit sandbox's network policy blocks that host, and the brief says never to load test production. No real Lighthouse score, CDN cache headers, cold-start time or deployed WebSocket behaviour. |
| Supabase latency and limits | Not touched. Local PostgreSQL has about zero network latency, so every HTTP latency below is **optimistic**: in production each request pays 2 to 4 sequential database round trips (see below). |
| Auth and workspace (room) pages in Lighthouse | They need a signed-in session; only the landing page was audited. INP was not measured (needs real interaction). |
| Real GPU rendering | Headless Chromium paints in software, so absolute frame times in the scroll test are pessimistic. |

## 1. Frontend

**The whole app, including the code editor, ships as one 3.08 MB script** (822 KB gzipped) that every visitor downloads and parses
before the landing page is interactive. Only the landing `Showcase` section is split out (5 KB).

```
dist/assets/index-*.css      174.0 kB | gzip  32.8 kB
dist/assets/Showcase-*.js      5.1 kB | gzip   1.7 kB
dist/assets/index-*.js     3,078.8 kB | gzip 821.8 kB
```

Composition by input source size (source map): `monaco-editor` 6.5 MB of 7.9 MB (**82%**), react-dom 0.53 MB, the app itself
0.30 MB, yjs 0.29 MB, lib0 0.15 MB, socket.io/engine.io about 0.12 MB.

Why Monaco is in the bundle: `App.jsx` renders `@monaco-editor/react`, which loads Monaco **at runtime from jsDelivr**, but
`y-monaco` does `import ... from 'monaco-editor/esm/vs/editor/editor.api.js'`, so Vite bundles a second copy of Monaco's core
into the main chunk. The app never uses the bundled copy for the editor it shows. The editor also depends on a third-party CDN
at runtime (allowed in the CSP), and the Google Fonts stylesheet in `index.html` is render-blocking.

Lighthouse, landing page, simulated throttling (mobile = slow 4G + 4x CPU):

| Setup | Profile | Score | FCP | LCP | TBT | CLS | Transfer |
|---|---|---|---|---|---|---|---|
| Express static, no compression (`npm start`) | mobile | 50 | 2.0 s | 18.5 s | 860 ms | 0 | 3.2 MB |
| Express static, no compression | desktop | 80 | 0.5 s | 3.1 s | 60 ms | 0 | 3.2 MB |
| gzip static server (CDN stand-in) | mobile | **65** | 1.5 s | **6.5 s** | 420 ms | 0 | 0.9 MB |
| gzip static server | desktop | **95** | 0.5 s | 1.3 s | 30 ms | 0 | 0.9 MB |

- Lighthouse flags 2.4 MB of unused JavaScript on first load (uncompressed figure).
- Express serves `Cache-Control: public, max-age=0` and no compression. That matters only if static files are served from Express;
  on Vercel the frontend service is separate and Vercel sets its own headers (not verified, see above).
- Landing-page scroll (headless, software rendering): desktop 0 long tasks; mobile with 4x CPU throttle **116 long tasks totalling
  10.6 s, longest 211 ms** over one scroll through the page. The scroll code itself is already well built (passive listeners, one
  `requestAnimationFrame` loop, values written as CSS variables), so the cost is probably paint, not script: many `backdrop-filter`
  and `filter: blur()` layers, a large SVG `feTurbulence` noise background and big blurred pseudo-elements. I did not isolate
  the culprit; that needs a profile on a real device.
- No raster images in `dist`; fonts come from Google Fonts. No image weight problem found.

## 2. Backend

Per authenticated request the server runs **2 to 4 sequential SQL statements** (counted from the PostgreSQL log): one session
check on every request (`select 1 from sessions ...`, deliberately so sign-out is immediate), then membership/access, then the
query itself. Examples: `get-me` 2, org detail 3, bug list 4, timeline 4.

Query plans on a seeded database (2,000 users, 39,000 bugs, 295,000 timeline events, 30,000 notifications; `explain.sql`):

| Query | Execution time | Note |
|---|---|---|
| session check, my orgs, project list, bug list (20,000-bug project), bug list filtered by status, notification list | 0.02 to 0.5 ms | All use indexes. Keyset pagination works well. |
| unread notification count (3,000 unread) | 1.5 ms | Index-only scan |
| bug count for a project (20,000 bugs) | 4.5 ms | Counts via bitmap scan; grows linearly |
| project timeline, first page | 8.7 ms | Planner chose the primary key and discarded 95,000 rows; probably an artifact of how I seeded (one project holds 68% of all events) but it shows the plan can flip for a very large project |
| **history of one bug** | **39 ms** | `payload->>'bugId'` has no index: it walks the project's whole event log (295,000 rows examined for 10 hits). Grows with project age. |

So the database is not the problem at this size. The cost is the **number of round trips**, which local testing hides.

Other findings:

- `GET /api/rooms` returns every public room plus yours with no limit or pagination; the load tests alone grew its response to
  about 10 KB average per call.
- Connection pool is 1 per Vercel instance (correct for the transaction pooler). With `DATABASE_POOL_MAX=1` throughput on the same
  hardware dropped from about 900 to about 540 req/s at 50 users, because all statements of an instance queue behind one connection.
- Rate limiters and the failure trackers are in-memory per process. On several serverless instances every instance counts
  separately, so the limits are weaker than they read (the code comment already says this).
- Realtime document persistence rewrites the **whole** document every 2 s while it is being edited (`yjsPersistence.js`). Not
  measured separately; it scales with active documents, not users.

## 3. Realtime: where it runs, and whether it can work on Vercel

Socket.IO and `y-socket.io` run **inside the same Express process as the API** (`backend/server.js`). All room and document state is
in that process's memory: the `y-socket.io` documents, `liveRooms` (who is in which room, admin, pending requests), and awareness.

Vercel's current documentation (page last updated 2026-08-10) says Vercel Functions can serve WebSockets, but also that:

- a connection is pinned to one function instance, and **new connections are not guaranteed to reach the same instance**;
- state, rooms and presence must live in an external store, not in memory;
- Socket.IO must use the WebSocket transport directly (`transports: ['websocket']`), because its default HTTP long-polling
  spreads requests over instances;
- connections close when the function reaches its maximum duration.

Codemon's clients use Socket.IO's default transports (`App.jsx` creates the main socket with `io(undefined, { auth })` and the
Yjs provider with default options), there is no adapter or external store, and `liveRooms` and the Yjs documents are per instance.
**Inference, not verified on the deployed site:** with one warm instance (low traffic) everything appears to work, which fits "it
worked now". As soon as two instances exist, two people in the same room can land on different instances and not see each other, a
polling handshake can hit the wrong instance, and a room's admin and member lists can disagree. This is a correctness risk before
it is a speed risk, and it gets worse with more users. Verify it against the deployment (open the same room from two networks
repeatedly, check Vercel's function instance logs) before relying on it.

Limits in code: public rooms hold at most **20** people (`PUBLIC_ROOM_LIMIT`), an organization document is capped by the organization
member limit (**50** by default, `ORG_MEMBER_LIMIT`).

## 4. Capacity (local, one core)

Server pinned to one core; generators on the other three; local PostgreSQL. "Editor" = a client connected to a document through
the app's own `y-socket.io` client, sending edits and cursor moves. Every edit is delivered to the 19 other people in a 20-person room.

**Realtime**

| Editors | Rooms | Per-editor activity | Server CPU (one core) | Edits/s achieved vs offered | Delivery | Propagation p50 / p99 (worst generator) |
|---|---|---|---|---|---|---|
| 20 | 1 | 2 edits/s + 5 cursor/s | 32% | 38 / 40 | 100% | 1 / 5 ms |
| 200 | 10 | 2 + 5 | 90% | 326 / 400 | 100% | 2 / 7 ms |
| 500 | 25 | 1 + 1 | 85% | 442 / 500 | 100% | 1 / 6 ms |
| 1,000 | 50 | 1 + 1 | 88% | 655 / 1,000 | 100% | 1 / 7 ms |
| 1,500 | 75 | 1 + 1 | 85% | 589 / 1,500 | 100% | 1 / 7 ms |
| 50 in one shared document | 1 | 1 + 1 | 59% | 39 / 50 | 100% | 3 / 12 ms |

How to read it: nothing failed (all connections synced, no lost updates, every room converged to identical text), but **the single
server core saturates at roughly 450 to 650 edits per second in total**, however many people are connected. That is the first
bottleneck: single-threaded fan-out in Socket.IO and `y-socket.io`. In practice about **500 people actively editing (in rooms of 20)
is the knee for one core**; 1,000 to 1,500 can stay connected, but the achieved edit rate flattens. Latencies are a **lower bound**:
at the high rows the load generators were also near saturation and could not send the full offered rate (that is why "achieved" is
below "offered"). More than 50 people in one shared document was not measured reliably (the single generator process was the limit);
it is also above the current 50-member organization cap.

Memory: 82 MB idle; peak resident memory about 650 MB with 1,000 to 1,500 sockets and an unlimited heap. Not a leak: with the heap
capped at 160 MB, five consecutive 500-client runs held steady at about 150 MB afterwards.

**HTTP** (50 to 100 virtual users looping over 8 dashboard reads with no think time, server on one core, loopback database)

| Setup | Throughput | p50 / p95 / p99 |
|---|---|---|
| pool 10, 50 users | 897 req/s | 51 / 95 / 123 ms |
| pool 10, 100 users | 1,015 req/s | 91 / 156 / 185 ms |
| pool 1 (Vercel setting), 50 users | 541 req/s | 83 / 149 / 175 ms |

Throughput plateaus near 1,000 req/s per core, so the latency growth from 50 to 100 users is queueing, not slower queries.
**Sign-in**: 40 to 55 per second per core (Argon2id, deliberately CPU and memory heavy), about 0.7 s each when 30 to 50 arrive at once.

**What this means for "how many people can it handle"** (assumptions stated, treat as estimates): one core served about 1,000
dashboard-style reads per second, which is on the order of a hundred full dashboard loads per second, so read traffic is rarely the
limit. A burst of sign-ins (a class logging in together) is: 100 simultaneous logins take roughly 2 s on one core. For realtime,
about 500 simultaneously active editors per core in rooms of 20. These are single-core local numbers; production is also bounded by the number
and size of serverless instances, the Supabase plan's connection and CPU limits, and the cross-instance realtime problem above,
none of which I measured.

## 5. Prioritized plan (nothing built yet)

| # | Item | Why (evidence above) | Effort | Expected effect |
|---|---|---|---|---|
| 1 | **Decide where realtime runs.** Move Socket.IO/Yjs to a small always-on service (one process per region, rooms pinned to it), or keep Vercel with websocket-only transport plus an external store and adapter. | Correctness at more than one instance; in-memory room state; Vercel doc constraints | M to L | Realtime stays correct as users grow. Recommended: dedicated service, since Yjs documents are in memory and a store adapter does not make them shareable. |
| 2 | **Split the bundle:** lazy-load the workspace/editor, and stop `y-monaco` from pulling in a second Monaco (alias it to the loader's instance, or bundle Monaco once and drop the CDN). | 82% of source is Monaco; landing ships all of it; mobile LCP 6.5 s, TBT 420 ms | S to M | Landing and auth would no longer pay for the editor. Size win to be measured after the change, not promised. |
| 3 | **Co-locate** Vercel function region and Supabase region; check it first (free). | 2 to 4 sequential round trips per request, hidden locally | S | Likely the largest API latency lever; unmeasured |
| 4 | **Cut round trips**: fold the session check into the main query or cache it for a few seconds per instance (trade-off: revocation delay of a few seconds unless invalidated by event). | 1 of every 2 to 4 statements is the session check | M | Fewer RTTs per request |
| 5 | **Add an expression index** for bug history, e.g. `(project_id, (payload->>'bugId'), id desc)`, and bound `/api/rooms` (limit, pagination). | 39 ms and growing; unbounded list | S | Removes two growth cliffs |
| 6 | **Landing paint cost** on mobile: profile on a real device, then reduce stacked blur/backdrop-filter and the SVG noise layer, add `content-visibility` below the fold, drop the render-blocking font stylesheet (self-host with `font-display: swap`). | 116 long tasks in the throttled run (software-rendered, so confirm on device) | M | Smoother scroll on phones |
| 7 | **Serve static files with compression and immutable caching** if `npm start` or any non-Vercel host serves the build. | max-age=0, no gzip: Lighthouse 50 vs 65 on mobile | S | Only relevant outside Vercel |
| 8 | **Shared rate-limit store** (Redis/Upstash or the database) once there is more than one instance. | Per-instance in-memory counters | S to M | Limits mean what they say |
| 9 | **Realtime throughput** if item 1 leaves you near the ceiling: shard rooms across processes, throttle awareness (cursor) updates, switch persistence to an append-only update log. | Single core saturates at 450 to 650 edits/s | M to L | Raises the knee beyond about 500 active editors per core |

Suggested order: 1 and 3 first (they decide whether the numbers above even apply), then 2 (biggest visible win), then 5, 4, 6.

## Update: plan item 2 (duplicate Monaco removed from the bundle)

`y-monaco`'s import of Monaco's core API is now aliased to `frontend/src/features/editor/monacoShim.js`, which hands it the classes of
the Monaco that `@monaco-editor/react` already loads from the CDN (`window.monaco`). Same measurement method as above (local build,
gzip static server as a CDN stand-in, simulated mobile and desktop throttling):

| | Before | After |
|---|---|---|
| Main script | 3,078.8 kB (gzip 821.8 kB) | **525.9 kB (gzip 160.3 kB)** |
| CSS | 174.0 kB (gzip 32.8 kB) | 99.6 kB (gzip 20.7 kB) |
| Landing transfer | 898 kB | **244 kB** |
| Mobile score / LCP / TBT | 65 / 6.5 s / 420 ms | **82 / 3.0 s** / 470 ms (TBT unchanged within run-to-run noise) |
| Desktop score / LCP | 95 / 1.3 s | **99 / 0.8 s** |

Still open from the plan: the editor and workspace code still ship with the landing page (`App.jsx` is one module), TBT on mobile is
now dominated by the landing page's own main-thread work (item 6), and fonts are still render-blocking.

Verified in a real browser (Chromium, Monaco served from the local copy of the same version the CDN serves): the editor mounts, typing
works and `MonacoBinding` attaches, before and after the change identically. Not a regression, but worth knowing: in that two-browser
run the second user's editor did not show the first user's text and the first user's edits did not appear for the second, even though
sync traffic flowed and a fresh client joining afterwards did see the first user's text. This happened identically on the old build,
so it is not caused by this change; it needs its own investigation (possibly the joiner seeding its own `main.js` before the server
state arrives, `App.jsx` `onSync`), and the headless test may be racing in a way real users do not.
