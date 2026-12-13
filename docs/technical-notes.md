# Codemon technical notes

A realtime collaborative coding workspace. Several people edit the same file at once, see who is online, watch each other's cursors and selections, and organize themselves into organizations with role-based access.

- Editor: Monaco, bound to a shared Yjs document
- Realtime: Socket.IO transport via `y-socket.io`
- API and auth: Express, PostgreSQL on Supabase (`pg`, plain SQL migrations), short-lived JWT access token plus rotating httpOnly refresh cookie, Argon2id, optional email OTP
- Frontend: React 19, Vite, Tailwind 4

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React UI] --> MB[Monaco + y-monaco]
    MB <--> YD[(Y.Doc + Awareness)]
    UI --> API[REST client]
  end

  subgraph Server["Node server (Express + Socket.IO)"]
    RT[Document authorization<br/>src/realtime.js]
    YS[y-socket.io<br/>one namespace per document]
    ROUTER[Org router<br/>src/orgs/router.js]
    SVC[Org service<br/>RBAC, invites, limits]
    RL[Rate limiter]
    REPO[Repository interface]
    ROUTER --> RL --> SVC --> REPO
    SVC -. events: member-removed, org-deleted .-> RT
    RT --> YS
  end

  YD <-- "WebSocket: Yjs updates + awareness" --> YS
  API -- "HTTPS + Bearer JWT" --> ROUTER
  REPO --> DB[(PostgreSQL)]
  YS --> PERSIST[Yjs snapshot persistence] --> DB
```

Layering rule: `router` knows HTTP, `service` knows business rules, `repository` knows the database. The service never imports Express or a database driver, so the same tests run in milliseconds against an in-memory repository and, when `TEST_DATABASE_URL` is set, against real PostgreSQL.

## Realtime design: why a CRDT (Yjs) and not OT

| | Yjs (CRDT) | Operational Transform |
|---|---|---|
| Server role | Relay and optional persistence. Merges are done by every peer. | Central server must order and transform every operation |
| Offline and reconnect | Edits made offline merge cleanly | Needs operation history and rebasing on the server |
| Convergence | Guaranteed by data structure design | Guaranteed only if transform functions are correct; notoriously hard to get right |
| Cost | Metadata grows with history (mitigated by GC and compaction) | Smaller documents, but server complexity and a single ordering point |
| Ecosystem | Monaco, CodeMirror, ProseMirror bindings, awareness protocol for cursors | Mature (Google Docs, ShareDB) but fewer maintained editor bindings |

Decision: Yjs. The server stays small and horizontally simpler, cursors and presence come from the same library (`Awareness`), and the Monaco binding already exists. Trade-off accepted: document metadata overhead, and no server-side authority over content (the server cannot validate individual edits, only who may connect).

Presence: each client publishes `{ name, color }` in awareness. Color is derived deterministically from the username (`features/presence/colors.js`), so a person looks the same on every client. `useRemoteCursorStyles` turns awareness state into per-peer CSS for the carets and selections that `y-monaco` renders.

## Organizations and RBAC

Roles: `owner` (creator), `admin` (the "sub-admin" or second admin), `member`.

| Permission | Owner | Admin | Member |
|---|---|---|---|
| View org, members; collaborate in workspace | yes | yes | yes |
| Add member by username | yes | yes | no |
| Create, list, revoke invite links | yes | yes | no |
| Rotate organization code | yes | yes | no |
| Remove a member | yes | yes (members only) | no |
| Promote member to admin | yes | yes | no |
| Demote admin to member | yes | no | no |
| Remove an admin | yes | no | no |
| Delete organization | yes | no | no |
| Leave organization | no | yes | yes |

Two rules sit on top of the table in `backend/src/orgs/roles.js`: an actor may only act on someone of strictly lower rank, and the owner can never be removed or demoted. The table is the only place permissions are defined; changing a policy is a one-line edit plus a test.

Product decision to confirm: the brief says a sub-admin shares the admin's powers. I implemented "shares everything day-to-day" but kept organization deletion, demoting admins and removing admins owner-only, so two admins cannot lock each other or the creator out. If you want full parity, change three entries in `PERMISSIONS` and drop the rank rule for admins.

Member limit: `ORG_MEMBER_LIMIT` (default 50, in `backend/src/config.js`). Enforcement is atomic: in one transaction the repository runs `update organizations set member_count = member_count + 1 where id = $1 and member_count < $2`, then inserts the membership. The UPDATE takes a row lock, so concurrent joins queue and each re-checks the committed count; a failed insert rolls back to a savepoint and releases the seat. Tests fire 20 racers at a limit of 5 on both repositories, and 200 racers at a limit of 10 on PostgreSQL, and assert the exact member count.

## Projects and teams

Inside an organization, admins create projects and teams. A person's effective role on a project is the highest of their direct role and the roles of assigned teams they belong to; org owners and admins are implicit leads. Projects are private to participants and org admins, other organizations always get 404, archived projects are read-only, and every change is recorded in an append-only `project_events` log that the later timeline reads. Design, permission matrix, API and the deliberately deferred list are in [docs/collaboration.md](collaboration.md).

## Bug tracker

Each project has a Bugs tab. Testers, contributors and leads report bugs (type, severity, steps, expected and actual, environment, optional code reference); everyone with access can read them and comment with `@mentions`, which notify in-app. Contributors can request to resolve a bug, a lead approves, and the approved person is shown as the resolver next to the bug key. Statuses follow a fixed workflow and every change lands in the project history. Details in [docs/collaboration.md](collaboration.md).

## Joining: invite links and organization codes

| | Invite link | Organization code |
|---|---|---|
| Format | 256-bit random token in `/join/<token>` | 10 characters from a 32-symbol alphabet (50 bits), shown as `XXXXX-XXXXX` |
| Stored as | SHA-256 hash only; raw token shown once | Plain, unique, visible to admins only |
| Expiry | 1 hour to 30 days (default 7 days) | None, but rotatable |
| Use limit | 1 to 50 uses, atomic consume | Org member limit |
| Revocation | Per invite, immediate | Rotate invalidates the old code |
| Intended for | Individuals | Classrooms and bulk onboarding |

Controls common to both:
- Rate limit: 10 join attempts per 15 minutes per (user, IP). At 50 bits of entropy and that rate, enumeration is infeasible.
- Uniform failure: unknown, malformed, expired and revoked all return the same 404 message, so responses do not reveal which codes exist.
- Joining requires a verified account (every API route needs an access token).
- Already-a-member does not burn an invite use; a join that fails on the member limit refunds the use.
- Non-members get 404, not 403, for organizations they cannot see.

## Data model (PostgreSQL)

Schema lives in `backend/migrations/*.sql` and is applied by `npm run migrate` (or `AUTO_MIGRATE=true` at boot). The runner records applied files in `schema_migrations` and takes a transaction-scoped advisory lock, so two instances starting together cannot double-apply.

```mermaid
erDiagram
  users ||--o{ memberships : has
  organizations ||--o{ memberships : has
  organizations ||--o{ invites : has
  users ||--o{ sessions : has
  users ||--o{ organizations : owns
  users { uuid id PK
          text username UK
          text email UK
          text password_hash
          bool is_verified }
  organizations { uuid id PK
          text name
          text code UK
          uuid owner_id FK
          int member_count }
  memberships { uuid org_id PK
          uuid user_id PK
          text role }
  invites { uuid id PK
          uuid org_id FK
          text token_hash UK
          timestamptz expires_at
          int max_uses
          int uses
          timestamptz revoked_at }
  sessions { uuid id PK
          uuid user_id FK
          text refresh_token_hash UK
          timestamptz expires_at }
```

`sessions` also carries `previous_token_hash`, `rotated_at`, `last_used_at`, `absolute_expires_at`, `revoked_at` and `revoked_reason` (migration `002_session_rotation.sql`).

Also: `otps` (keyed-hash one-time codes, 5 minute lifetime) and `yjs_documents(name, state bytea)` for collaborative document snapshots.

Integrity is enforced by the database, not only by code: foreign keys with `ON DELETE CASCADE` (deleting an org removes memberships and invites), a partial unique index allowing exactly one `owner` per org, a role `CHECK`, `uses <= max_uses`, `member_count >= 0`, and unique usernames and emails. Usernames are no longer denormalised; member lists join `users`.

Supabase note: tables in `public` are reachable through Supabase's REST API with the public anon key. The migration enables Row Level Security with no policies on every table, which denies that path entirely. The Node server connects as the privileged `postgres` role, which bypasses RLS, so it is unaffected. A test asserts RLS is on for every table.

Document persistence: `src/db/yjsPersistence.js` stores one merged Yjs snapshot per document, saved two seconds after the last edit and again when the last editor leaves. Trade-off: up to two seconds of edits can be lost in a crash, and each save writes the whole state. The scaling path is an append-only update log with periodic compaction.

## API

All routes below require `Authorization: Bearer <access token>`. Errors are `{ code, message }`. The auth endpoints (`/api/auth/*`: `register`, `login`, `verify-otp`, `send-otp`, `refresh-token` (POST), `logout`, `logout-all`, `sessions`) are described under Authentication and session security.

| Method and path | Purpose | Min role |
|---|---|---|
| `GET /api/orgs` | My organizations | member |
| `POST /api/orgs` | Create (caller becomes owner) | any user |
| `GET /api/orgs/:id` | Detail; includes `code` for admins | member |
| `DELETE /api/orgs/:id` | Delete org, memberships, invites | owner |
| `GET /api/orgs/:id/members` | List | member |
| `POST /api/orgs/:id/members` | Add by username | admin |
| `PATCH /api/orgs/:id/members/:userId` | `{ role: "admin" \| "member" }` | admin to promote, owner to demote |
| `DELETE /api/orgs/:id/members/:userId` | Remove | admin (lower ranks only) |
| `DELETE /api/orgs/:id/members/me` | Leave | member (not owner) |
| `POST /api/orgs/:id/code/rotate` | New org code | admin |
| `GET/POST /api/orgs/:id/invites` | List / create `{ ttlHours, maxUses }` | admin |
| `DELETE /api/orgs/:id/invites/:inviteId` | Revoke | admin |
| `POST /api/orgs/join/code` | `{ code }` | any user |
| `POST /api/orgs/join/invite` | `{ token }` | any user |

## WebSocket layout

- Namespace per document: `/yjs|y-org:<orgId>`. The org workspace is one Yjs document containing the file map.
- Handshake: `auth.token` is the access token. The server authorizes against the namespace actually being joined (not a client-supplied field) and requires current org membership.
- Eviction: removing a member or deleting an org disconnects their live sockets immediately via service events. Tested end to end in `test/realtime.test.js`.
- Messages: Yjs sync steps and awareness updates only. No application data travels outside the CRDT.

## Authentication and session security

### Threat model

Who we defend against: (1) someone who steals a token (XSS, a log, a shared machine), (2) someone guessing passwords or one-time codes, (3) a malicious site making the victim's browser call our API (CSRF), (4) someone who reads a database dump, (5) a signed-out or removed user whose old token is still unexpired. Out of scope: a compromised server process, a compromised user device, and denial of service beyond per-process rate limits.

### Design

| Piece | Choice | Why and trade-off |
|---|---|---|
| Access token | JWT, HS256, 10 minutes (`ACCESS_TOKEN_TTL_SECONDS`), kept in JavaScript memory only | Short life bounds the damage of a leak. Not in `localStorage`, so an XSS cannot read it from storage (it can still use the page's own memory while it runs; see below). |
| Verification | Algorithm pinned to HS256, `iss=codemon`, `aud=codemon-api`, header `typ=at+jwt`, `exp`, and `sid`/`sub` required | The algorithm comes from our code, never from the token header, so `alg=none` and algorithm-confusion tokens fail. `typ` and `aud` stop other JWTs being replayed here. |
| Refresh token | 256 random bits (not a JWT), only its SHA-256 is stored, delivered as an `httpOnly`, `SameSite=Strict`, `Secure` (in production), path-scoped cookie | Nothing to decode or forge, and JavaScript cannot read it. SHA-256 is enough for a value that is already 256 bits of entropy (unlike passwords). |
| Rotation | Every refresh replaces the token. The previous hash is kept next to the new one | Lets us tell "someone used an old token" apart from "never seen". |
| Reuse detection | A rotated token presented after a 10 second grace window revokes the whole session | A copied token is useless to a thief after the owner's next refresh, and a thief who refreshes first gets noticed when the owner comes back. Both lose the session; the owner signs in again. The grace window exists so two browser tabs refreshing together are not mistaken for theft. |
| Sessions | One row per device in `sessions`: list (`GET /api/auth/sessions`), revoke one (`DELETE /api/auth/sessions/:id`), sign out everywhere (`POST /api/auth/logout-all`), 7 day sliding expiry, 30 day absolute cap | Revocation is a row update. |
| Revocation takes effect immediately | `requireActiveSession` checks the session row on each REST call, and socket connects | One indexed query per request buys "logout means logged out now" instead of "logged out in up to 10 minutes". `requireAccessToken` (stateless, no database) still exists for places that do not need it. |
| Passwords | Argon2id (19 MiB, 2 passes, 1 lane, OWASP minimum) via `@node-rs/argon2`. Old scrypt and unsalted SHA-256 hashes still verify and are rehashed on the next login | Memory-hard, so GPUs gain little. Raise `ARGON2_OPTIONS` if your server can afford it; each hash records its own parameters. |
| Enumeration | Unknown users cost the same hash time as wrong passwords, with an identical 401. `send-otp` answers identically for any address | Removes the two common oracles. Registration still says "already registered": the form has to tell people, so the real mitigation is turning on email verification. |
| Throttling | Per IP request caps on login, register, OTP and refresh. Lockout after 5 failures per client and account (15 minutes) and 20 failures per account across all clients | Per client locks stop a single attacker without letting them lock the real owner out from elsewhere; the per account ceiling still stops a distributed attack. In memory and per process: use a shared store (Redis) with several instances. |
| One-time codes | Keyed HMAC (derived from `JWT_SECRET`), 5 minute life, 5 attempts per code, plus a throttle | A plain hash of six digits can be reversed in a second from a leaked table. |
| CSRF | Refresh is `POST`, cookie is `SameSite=Strict` and path-scoped, and every `POST` under `/api/auth` rejects a foreign `Origin` or cross-site `Sec-Fetch-Site` | Defence in depth. API calls need the bearer header, which a cross-site page cannot attach, so they are not CSRF-exposed in the first place. |
| Headers | `helmet` (HSTS, `nosniff`, frame denial, no `X-Powered-By`), `Cache-Control: no-store` on `/api`, CSP | CSP is report-only until `CSP_ENFORCE=true`, because Monaco loads from jsDelivr and uses blob workers. Check the browser console for violations, then enforce. |
| Sockets | Token verified at connect, session checked at connect, socket cut at the token's `exp` or the moment the session is revoked. The client sends `reauth` with each renewed token so nothing visibly reconnects | A handshake-only check leaves a socket authorized forever. The token travels in the socket `auth` payload, not a cookie, so cross-site WebSocket hijacking does not apply. |
| Boot checks | `JWT_SECRET` must be present, 32+ characters, not a placeholder, and not low-entropy (fewer than 12 distinct characters) | Length alone is not strength. |

### Why not store the access token in a cookie or localStorage?

`localStorage` is readable by any script on the page, so one XSS exfiltrates a long-lived credential. A cookie is invisible to scripts but sent automatically, which creates CSRF. Splitting the roles gets most of both: the long-lived credential (refresh token) is an httpOnly SameSite=Strict cookie that scripts cannot read, and the short-lived one lives in memory. The remaining risk is an XSS acting as the user while the page is open; that is what the CSP and the short lifetime limit, and it is why input escaping in the editor still matters.

### Several accounts in one browser (per-tab sessions)

A browser profile has one cookie jar, so a single refresh cookie made every tab the same user: signing in as B in a second tab overwrote A's cookie, and A's next refresh, reload or socket reconnect silently became B (joining an organization then used the wrong identity too). Only the cookie was shared; REST and sockets already identify the caller by the bearer access token alone, including the join, remove, promote and delete endpoints.

Behaviour now: **each tab owns its own session.** The tab keeps a random id in `sessionStorage`, sends it as `X-Tab-Id` on `/api/auth/*`, and the server names the refresh cookie `rt_<tabId>` (still `httpOnly`, `SameSite=Strict`, rotating, reuse-detected, revocable). Two tabs can be signed in as two users at once and never overwrite each other. The org join flow uses the access token of the tab that clicked.

| Chosen | Why | Rejected |
| --- | --- | --- |
| Per-tab cookie name keyed by a tab id | Keeps the refresh token out of JavaScript and all hardening properties unchanged | Refresh token in `sessionStorage`: any XSS could exfiltrate it |
| No cross-tab identity sync | Each tab is independent by design | "Signed in as X in another tab" prompt: unnecessary once tabs cannot affect each other |

Limits to know:
- A **new tab starts signed out** (it has no id and so no cookie). Reload keeps the session; closing the tab abandons it. Its cookie lives until the refresh expiry and the server row until `deleteStaleSessions`, or until you sign out, which clears both.
- A duplicated tab copies `sessionStorage`; tabs ask each other over `BroadcastChannel` and the copy takes a new id (so it starts signed out too). Browsers without `BroadcastChannel` may share a session in that one case.
- The tab id is a label, not a secret; the cookie value authenticates. The server accepts only `[A-Za-z0-9_-]{16,64}` so it cannot be used to craft cookie names.
- Each signed-in tab adds one small cookie (browsers allow roughly 180 per site). Clients that send no tab id (curl, scripts) keep the single legacy `refreshToken` cookie. Cookies from before this change are ignored: sign in once more.
- "Sign out everywhere" revokes all of a user's sessions, in every tab.
- As defence in depth, a refresh that returns a different user than the tab started with signs the tab out instead of switching.

Tests: `backend/test/auth-tabs.test.js` (two tabs, one cookie jar, DB needed) and `frontend/src/features/auth/tabSession.test.js`.

### Evaluating it

`backend/test/auth-security.test.js` covers each property above: alg=none, other algorithms, tampered payload and signature, expiry, wrong issuer, audience and type, rotation, reuse detection, the benign two-tab race, absolute lifetime, legacy sessions, GET refresh, CSRF origins, logout, per-device revoke, logout-all, enumeration, per IP rate limit, client and distributed lockout, input validation, legacy password upgrade, socket expiry and reauth, and that no secret reaches a response or a log. DB tests need `TEST_DATABASE_URL`.

Not done, deliberately: JWT secret rotation with a previous key (needs a `kid` and a second verification path), refresh token binding to a device fingerprint (brittle), password breach checks, and TOTP. These are the next steps if this goes beyond a learning project. The rooms feature's in-memory passkeys are compared with `!==` and stored in plain text; they are short-lived room secrets rather than account credentials, but they should be hashed and compared in constant time.

## Failure modes

| Failure | Behaviour |
|---|---|
| Two people join the last seat | One succeeds, one gets `org_full`; counter never exceeds the limit |
| Invite consumed then member add fails | Use is refunded |
| Member removed while editing | Socket dropped within one event loop turn; reconnect is rejected |
| Access token expires mid-session | Client renews at 80% of the token's life and hands the new token to live sockets (`reauth`). If it misses the window, the server drops the socket and the client refreshes and reconnects |
| Session revoked (logout, reuse detected) | REST returns 401 at once and live sockets are disconnected; refresh fails, client returns to sign-in |
| Server restarts | Clients reconnect and re-sync; documents reload from their last snapshot (at most two seconds of edits lost on a hard crash) |
| Database unreachable or `DATABASE_URL` unset | Auth and org routes return 503; `/health` and static files stay up |
| Pooled connection drops while idle | Pool error handler logs it; the next query opens a fresh connection |
| Client sends malformed ids | 404, not 500 |
| Rate limiter state lost on restart | Counters reset (acceptable for a single instance) |

## Known gaps and next steps

1. Document persistence stores whole snapshots; move to an update log plus compaction for large documents.
2. Horizontal scaling. The rate limiter and Socket.IO need Redis (adapter and shared counters) beyond one instance.
3. Per-file access control and read-only roles inside an org workspace.
4. The legacy ad-hoc room system in `server.js` is in-memory. Plan: retire it in favour of org workspaces.
5. `frontend/src/app/App.jsx` is a 1,100-line component. Extract the lobby, workspace and auth views as the next refactor.
6. Existing ESLint errors in `App.jsx` (unused variables) predate this work.
7. Existing MongoDB accounts are not migrated. Users re-register on the new database (a one-off export script can be added if real accounts matter).

## Running it

```bash
# 1. Database. Create a Supabase project, then Project Settings > Database > Connection string.
#    Put it in backend/.env (copy backend/.env.example; never commit .env):
#    DATABASE_URL=postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres
#    Percent-encode special characters in the password (@ becomes %40).
cd backend && npm install
cp .env.example .env                           # then edit .env; it is loaded automatically from backend/.env
npm run migrate                                # create tables
npm run dev                                    # http://localhost:3000
cd ../frontend && npm install && npm run dev   # http://localhost:5173
```

Supabase specifics:
- The direct host (`db.<ref>.supabase.co`) is IPv6 only. If your network lacks IPv6 the connection will time out; use the Session pooler string from the same dashboard page instead (same port 5432, pooler host). Transaction-pooler mode (port 6543) also works: the code uses no prepared statements or session-level locks.
- TLS: by default the server certificate is verified. Supabase uses its own CA. In the dashboard open Project Settings, Database, SSL Configuration and download the certificate. Save it as `backend/certs/prod-ca-2021.crt` and set `DATABASE_SSL_CA=certs/prod-ca-2021.crt`. A relative path is relative to `backend/`; an absolute path, `~/...` or the PEM text itself (newlines written as `\n`) also work. A "self-signed certificate in certificate chain" error means this is missing or wrong. `DATABASE_SSL=no-verify` is an explicit, less safe escape hatch for development.
- Local Postgres works too: `DATABASE_URL=postgresql://postgres@127.0.0.1:5432/codemon`; TLS is disabled automatically for localhost.

Tests: `cd backend && npm test` runs 29 tests on the in-memory repository. To run the same suite plus the PostgreSQL tests (migrations, concurrency, cascade, constraints, RLS, persistence), point at a disposable database:

```bash
createdb codemon_test
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/codemon_test npm test   # 56 tests
```

Never point `TEST_DATABASE_URL` at your Supabase project.

Troubleshooting startup: the backend now checks its configuration before it listens. A missing, short or placeholder `JWT_SECRET`, or a missing or placeholder `DATABASE_URL`, stops it with a list of what to fix (values are never printed). Generate a secret with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. After it starts, the first log lines say `Database connected as <role>`, or why not (wrong password or pooler user, unreachable host, certificate problem, or `tables are missing, run npm run migrate`). If the browser shows HTTP 500 with no message on `/api/auth/...` while the frontend runs on port 5173, the backend is usually not running (Vite's proxy answers 500 when nothing listens on port 3000): check the terminal where `npm run dev` runs in `backend`. Every real 500 from the backend is logged as `500 <method> <path>: <code>: <message>`.

Troubleshooting registration: a 503 from `/api/auth/register` has several distinct causes, and the server log (terminal running `npm run dev`) names the real one: a line starting `[auth]` with the error code and message. `Email verification is not configured` means verification is on (`REQUIRE_EMAIL_VERIFICATION=true`) but `EMAIL_USER` and `EMAIL_PASS` are missing (for Gmail use an app password); set it to `false` to skip email. `database unavailable` with a code such as `ECONNREFUSED` or a certificate message points at `DATABASE_URL` or `DATABASE_SSL_CA`. `cd frontend && npm test` runs the frontend unit tests.

`backend/.env` is loaded automatically (Node 20.12 or newer) by both `npm run dev` and `npm run migrate`, from any working directory. Real environment variables take precedence over the file, so hosting platforms need no `.env`. Restart the server after editing it.

Email verification is controlled by `REQUIRE_EMAIL_VERIFICATION` (default `false`). When off, registering creates an active account and signs the user in at once, sign-in is password only, and accounts left unverified by earlier attempts are activated on their first successful sign-in; no mail settings are needed. When `true`, registration and every sign-in send a one-time code by email (`EMAIL_USER` and `EMAIL_PASS` required), exactly as before. While it is off, anyone can register with any email address, so enable it before real users sign up (the server logs a warning at boot, louder when `NODE_ENV=production`).

Required environment variables: `DATABASE_URL`, `JWT_SECRET` (32+ characters). Required only with `REQUIRE_EMAIL_VERIFICATION=true`: `EMAIL_USER`, `EMAIL_PASS`. Optional: `ACCESS_TOKEN_TTL_SECONDS` (default 600), `REFRESH_TOKEN_TTL_DAYS` (7), `SESSION_MAX_AGE_DAYS` (30), `REFRESH_REUSE_GRACE_SECONDS` (10), `TRUST_PROXY` (set to `1` behind one proxy, otherwise login limits see only the proxy's IP), `COOKIE_SECURE`, `CSP_ENFORCE`, `REQUIRE_EMAIL_VERIFICATION`, `DATABASE_SSL_CA`, `DATABASE_SSL`, `DATABASE_POOL_MAX`, `AUTO_MIGRATE`, `APP_URL`, `CLIENT_ORIGIN`, `ORG_MEMBER_LIMIT`.

## Security notes

- No secrets in the repository; configuration is read from the environment.
- Socket.IO CORS was `*`; it is now same-origin unless `CLIENT_ORIGIN` is set.
- The JSON body limit is 100 KB everywhere except `/api/github` (50 MB), which now requires a signed-in session before the body is read (previously an anonymous caller could make the server buffer 50 MB).
- Document authorization previously trusted a client-supplied room id; it now checks the namespace being joined.
- The GitHub push endpoint takes a personal access token in the request body. Treat it as sensitive and do not log it.

## Inline code comments

Typing `@comment` at the start of a word in the editor removes the trigger and opens a small box under that line. Saving collapses it into a clickable label (`💬 name`) at the end of the line; clicking it shows the comment, and its author can edit or delete it. Comments live in the room document (`comments` map, text anchored with a Yjs relative position), so they sync in realtime, survive reloads through the existing room persistence, follow the code as it moves, move with a renamed file and go away with a deleted file. Each person picks their comment colour from the **Comments** button in the room header; it is stored in this browser (`localStorage`, per username) and applied to that person's existing comments in the document. The colour is only a border and a light tint behind normal theme text, so contrast holds for any colour in both themes. Code: `frontend/src/features/comments`. Limits: 500 characters, and "only the author edits or deletes" is a UI rule (the author name is client-supplied, like blame and history), not a server-enforced permission.

## Presence labels

Carets are labelled with the server-stamped username. The stock `y-socket.io` provider echoes every awareness update it *receives* back to the server, which let the server stamp the echoing client's name onto someone else's caret; `relayGuard.js` stops the echo on the client and `enforceAwarenessIdentity` now remembers which socket introduced each client id and keeps that socket's name.
