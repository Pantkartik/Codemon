# Codemon

A realtime collaborative coding workspace. Several people edit the same file at once, see who is online, watch each other's cursors and selections, and organize themselves into organizations with role-based access.

- Editor: Monaco, bound to a shared Yjs document
- Realtime: Socket.IO transport via `y-socket.io`
- API and auth: Express, PostgreSQL on Supabase (`pg`, plain SQL migrations), JWT access token plus httpOnly refresh cookie, email OTP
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

Also: `otps` (hashed one-time codes, 5 minute lifetime) and `yjs_documents(name, state bytea)` for collaborative document snapshots.

Integrity is enforced by the database, not only by code: foreign keys with `ON DELETE CASCADE` (deleting an org removes memberships and invites), a partial unique index allowing exactly one `owner` per org, a role `CHECK`, `uses <= max_uses`, `member_count >= 0`, and unique usernames and emails. Usernames are no longer denormalised; member lists join `users`.

Supabase note: tables in `public` are reachable through Supabase's REST API with the public anon key. The migration enables Row Level Security with no policies on every table, which denies that path entirely. The Node server connects as the privileged `postgres` role, which bypasses RLS, so it is unaffected. A test asserts RLS is on for every table.

Document persistence: `src/db/yjsPersistence.js` stores one merged Yjs snapshot per document, saved two seconds after the last edit and again when the last editor leaves. Trade-off: up to two seconds of edits can be lost in a crash, and each save writes the whole state. The scaling path is an append-only update log with periodic compaction.

## API

All routes require `Authorization: Bearer <access token>`. Errors are `{ code, message }`.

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

## Failure modes

| Failure | Behaviour |
|---|---|
| Two people join the last seat | One succeeds, one gets `org_full`; counter never exceeds the limit |
| Invite consumed then member add fails | Use is refunded |
| Member removed while editing | Socket dropped within one event loop turn; reconnect is rejected |
| Access token expires mid-session | REST returns 401, client refreshes. Live sockets stay up until they reconnect |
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

Required environment variables: `DATABASE_URL`, `JWT_SECRET` (32+ characters). Required only with `REQUIRE_EMAIL_VERIFICATION=true`: `EMAIL_USER`, `EMAIL_PASS`. Optional: `REQUIRE_EMAIL_VERIFICATION`, `DATABASE_SSL_CA`, `DATABASE_SSL`, `DATABASE_POOL_MAX`, `AUTO_MIGRATE`, `APP_URL`, `CLIENT_ORIGIN`, `ORG_MEMBER_LIMIT`.

## Security notes

- No secrets in the repository; configuration is read from the environment.
- Socket.IO CORS was `*`; it is now same-origin unless `CLIENT_ORIGIN` is set.
- The JSON body limit is 100 KB everywhere except `/api/github` (50 MB).
- Document authorization previously trusted a client-supplied room id; it now checks the namespace being joined.
- The GitHub push endpoint takes a personal access token in the request body. Treat it as sensitive and do not log it.
