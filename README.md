# Codemon

Codemon is a realtime collaborative coding workspace for student and faculty teams. People in an organization edit the same file together in a Monaco editor, see each other's live cursors, and manage projects, teams, milestones and bugs under one identity and one permission model.

Full-stack project: React 19 and Node.js on the frontend and API, PostgreSQL (Supabase) for data, Yjs over Socket.IO for realtime editing.

![Realtime presence in the editor](docs/ui/after-presence.png)

## The problem

Project groups usually coordinate with a chat group, a spreadsheet and a separate code editor. Access control, history and the editor are disconnected. Codemon puts them behind one sign-in, so who can edit a file, who can see a project and who filed a bug are answered by the same role system.

## Features

**Realtime editing**
- Shared Monaco editor bound to a Yjs CRDT document, so concurrent edits merge without a central ordering server
- Presence bar, live remote carets and selections, with a deterministic color per user
- Access is checked per document namespace; removing a member from an organization disconnects their live sockets immediately

**Organizations and access**
- Roles: owner, admin, member, with a single permission table and a rule that you can only act on someone of lower rank
- 50-member limit enforced atomically in the database (concurrent joins cannot exceed it)
- Join by invite link (256-bit token, stored hashed, expiring, use-limited) or by a unique organization code that admins can rotate

**Project management**
- Projects and teams inside an organization, with project roles (lead, contributor, tester, viewer) derived from direct grants and team assignments
- Milestones with a task checklist; progress is computed, not stored
- Bug tracker: a Tester role files bugs, comments with @mentions and in-app notifications, resolver requests that a lead approves, and a fixed status workflow
- Project timeline: filterable history of every change, plus the milestone schedule

## Screenshots

| Organization | Projects |
|---|---|
| ![Organization page, dark theme](docs/ui/after-org-dark.png) | ![Projects page, dark theme](docs/ui/after-projects-dark.png) |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React UI] --> MB[Monaco + y-monaco]
    MB <--> YD[(Yjs doc + awareness)]
    UI --> API[REST client]
  end

  subgraph Server["Node server (Express + Socket.IO)"]
    RT[Document authorization]
    YS[y-socket.io]
    ROUTER[Routers] --> SVC[Services: roles, rules, limits] --> REPO[Repository interface]
    SVC -. member removed / org deleted .-> RT
    RT --> YS
  end

  YD <-- "WebSocket: Yjs updates" --> YS
  API -- "HTTPS + Bearer JWT" --> ROUTER
  REPO --> DB[(PostgreSQL on Supabase)]
  YS --> SNAP[Yjs snapshots] --> DB
```

The backend is layered as router (HTTP) to service (business rules) to repository (SQL). Services never import Express or a database driver, so the same tests run against an in-memory repository in milliseconds and against real PostgreSQL when a test database is configured.

## Tech stack

| Area | Technology |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS 4, Monaco (`@monaco-editor/react`) |
| Realtime | Yjs, `y-monaco`, `y-socket.io`, Socket.IO |
| Backend | Node.js 20.12+, Express 4, plain SQL migrations |
| Database | PostgreSQL on Supabase (`pg`) |
| Auth | JWT (`jsonwebtoken`), Argon2id (`@node-rs/argon2`), optional email OTP (`nodemailer`) |
| Hardening | `helmet`, per-IP and per-account rate limits |
| Testing | Node's built-in test runner (`node --test`) |
| Deployment config | `vercel.json` routing the frontend, API and Socket.IO paths |

## Security highlights

- **Short-lived access tokens**: JWT pinned to HS256 with issuer, audience and type checks; 10 minute default; kept in memory, not `localStorage`
- **Rotating refresh tokens**: 256-bit random value, only its SHA-256 is stored, delivered in an httpOnly, SameSite=Strict cookie
- **Reuse detection**: presenting an already-rotated refresh token (outside a short grace window for parallel tabs) revokes the whole session
- **Revocation is immediate**: REST calls and socket connects check the session row; live sockets are cut when a session is revoked or the token expires
- **Argon2id** password hashing, with older hashes upgraded on next login
- **CSRF and headers**: origin and `Sec-Fetch-Site` checks on auth POSTs, `helmet`, `no-store` on API responses, CSP (report-only by default until enabled)
- **Rate limits and lockouts** on login, registration, OTP, refresh and join attempts
- **Tenant isolation**: ids from another organization return 404; composite foreign keys carry the organization id so cross-org links are rejected by the database; Row Level Security is enabled on every table

The threat model and trade-offs are written up in [docs/technical-notes.md](docs/technical-notes.md).

## Engineering decisions and trade-offs

- **Yjs (CRDT) over operational transform.** The server stays a relay with persistence, and cursors come from the same library. Cost: document metadata grows with history, and the server cannot validate individual edits, only who may connect.
- **MongoDB to PostgreSQL on Supabase.** Roles, membership limits and cross-entity rules need constraints and transactions. The 50-member cap uses a row-locked counter update in one transaction; tests race concurrent joins against a small limit and assert the exact member count. Existing Mongo accounts were not migrated.
- **Append-only event log for the timeline.** Every change writes a `project_events` row in the same transaction, so history cannot disagree with data and the timeline is a filtered read. Cost: every write path must record an event.
- **Computed progress and derived state.** Milestone percent and overdue status are calculated at read time so nothing can drift.
- **Tokens split by lifetime.** Long-lived credential in an httpOnly cookie, short-lived one in memory, to limit both XSS and CSRF exposure.
- **Per-tab sessions.** The refresh cookie is keyed by a per-tab id so two accounts can be signed in in one browser without overwriting each other.

## Testing

Counts from running the suites in this repository:

| Suite | Command | Result |
|---|---|---|
| Frontend unit tests | `cd frontend && npm test` | 32 passed |
| Backend | `cd backend && npm test` | 221 tests total: 106 pass, 115 skipped unless `TEST_DATABASE_URL` points to a PostgreSQL database |

The skipped backend tests are the PostgreSQL-backed ones (migrations, concurrency, constraints, RLS, persistence). I have not run them for this README, so I am not quoting a number for that configuration. Coverage areas include JWT attack cases (`alg=none`, tampering, wrong audience), rotation and reuse detection, role permissions, tenant isolation across every service method, the bug workflow, and realtime eviction.

## Quick start

Requires Node.js 20.12 or newer and a PostgreSQL database (a Supabase project or a local instance).

```bash
git clone https://github.com/Pantkartik/Codemon.git
cd Codemon/backend
npm install
cp .env.example .env     # then edit .env, never commit it
npm run migrate          # create tables
npm run dev              # API on http://localhost:3000

# in a second terminal
cd Codemon/frontend
npm install
npm run dev              # app on http://localhost:5173
```

Minimum `backend/.env` (placeholders only):

```
DATABASE_URL=postgresql://postgres:<password>@<host>:5432/postgres
JWT_SECRET=<random string of 32+ characters>
```

Generate a secret with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Email verification is off by default (`REQUIRE_EMAIL_VERIFICATION=false`). Supabase TLS setup and every optional variable are covered in [docs/technical-notes.md](docs/technical-notes.md).

## Project structure

```
backend/
  server.js            entry point
  src/auth/            tokens, passwords, sessions, auth events
  src/orgs/            organizations: router, service, roles, repositories
  src/collab/          projects, teams, milestones, bugs, timeline
  src/realtime.js      document authorization for Yjs sockets
  src/db/              migration runner, pool, Yjs persistence
  migrations/          001 to 005, plain SQL
  test/                backend tests
frontend/
  src/features/        auth, orgs, collab, presence
  src/ui/              shared components (dialogs, toasts, theme)
  src/design/          design tokens
docs/                  technical notes, collaboration design, design system
```

## Known limitations and roadmap

- Yjs documents are saved as whole snapshots two seconds after the last edit; a hard crash can lose up to two seconds. Next step: an update log with compaction.
- Rate limiting and Socket.IO are single-instance. Scaling out needs Redis for the adapter and shared counters.
- The editor workspace is one document per organization. Project-scoped documents and per-file permissions are not built yet (see [docs/collaboration.md](docs/collaboration.md)).
- A legacy in-memory room system in `server.js` still exists and is planned for removal.
- `frontend/src/app/App.jsx` is a large component that needs splitting, and it has pre-existing lint errors.
- Not implemented: TOTP, breach-checked passwords, JWT key rotation, a Gantt-style timeline, history export.
- No production deployment or real users are claimed; this is a learning and portfolio project.

## Documentation

- [Technical notes: realtime, RBAC, auth, failure modes](docs/technical-notes.md)
- [Projects, teams, milestones, bugs, timeline design](docs/collaboration.md)
- [Design system](docs/design-system.md)
