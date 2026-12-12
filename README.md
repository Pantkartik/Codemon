# Codemon

A realtime collaborative coding workspace. Several people edit the same file at once, see who is online, watch each other's cursors and selections, and organize themselves into organizations with role-based access.

- Editor: Monaco, bound to a shared Yjs document
- Realtime: Socket.IO transport via `y-socket.io`
- API and auth: Express, MongoDB (Mongoose), JWT access token plus httpOnly refresh cookie, email OTP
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
  REPO --> DB[(MongoDB)]
  YS -. optional .-> LDB[(LevelDB persistence)]
```

Layering rule: `router` knows HTTP, `service` knows business rules, `repository` knows the database. The service never imports Express or Mongoose, which is why 29 unit tests run in milliseconds against an in-memory repository.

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

Member limit: `ORG_MEMBER_LIMIT` (default 50, in `backend/src/config.js`). Enforcement is atomic: the Mongo repository reserves a seat with `findOneAndUpdate({ memberCount: { $lt: limit } }, { $inc: ... })`, so concurrent joins cannot overshoot. A test fires 20 concurrent joins at a limit of 5 and asserts exactly 5 members.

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

## Data model (MongoDB)

```
organizations { _id, name, code (unique), ownerId, memberCount, createdAt }
memberships   { _id, orgId, userId, username, role, joinedAt }   unique(orgId, userId), index(userId)
invites       { _id, orgId, tokenHash (unique), createdBy, expiresAt, maxUses, uses, revokedAt }
users, sessions, otps   (existing auth collections)
```

`username` is denormalised into memberships to list members without a join. Usernames are immutable today; if renaming is added, update memberships in the same operation. `memberCount` is a denormalised counter, kept consistent by the atomic reserve and by decrementing on removal.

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
| Server restarts | Clients reconnect and re-sync from peers. Without persistence, a document with no connected peers is lost |
| Server process has no database | Org routes return 503; the rest of the app stays up |
| Client sends malformed ids | 404, not 500 |
| Rate limiter state lost on restart | Counters reset (acceptable for a single instance) |

## Known gaps and next steps

1. Document persistence. Set `YPERSISTENCE` to a writable directory to enable LevelDB, or persist snapshots to MongoDB. Hosts with ephemeral disks (Render, Vercel) need the Mongo option.
2. Horizontal scaling. The rate limiter and Socket.IO need Redis (adapter and shared counters) beyond one instance.
3. Per-file access control and read-only roles inside an org workspace.
4. The legacy ad-hoc room system in `server.js` is in-memory. Plan: retire it in favour of org workspaces.
5. `frontend/src/app/App.jsx` is a 1,100-line component. Extract the lobby, workspace and auth views as the next refactor.
6. Existing ESLint errors in `App.jsx` (unused variables) predate this work.
7. The Mongo repository is verified only by the shared service tests against the in-memory twin; run `MONGO_TEST_URI=... npm test` in `backend` against a disposable database to exercise it directly.

## Running it

```bash
# backend/.env  (copy from backend/.env.example, never commit it)
cd backend && npm install && npm run dev      # http://localhost:3000
cd frontend && npm install && npm run dev     # http://localhost:5173
```

Tests: `cd backend && npm test` (29 tests: roles, service rules, rate limiter, HTTP flow, realtime authorization and eviction) and `cd frontend && npm test`.

Required environment variables: `MONGO_URI`, `JWT_SECRET` (32+ characters), `EMAIL_USER`, `EMAIL_PASS`. Optional: `APP_URL`, `CLIENT_ORIGIN`, `ORG_MEMBER_LIMIT`, `YPERSISTENCE`.

## Security notes

- No secrets in the repository; configuration is read from the environment.
- Socket.IO CORS was `*`; it is now same-origin unless `CLIENT_ORIGIN` is set.
- The JSON body limit is 100 KB everywhere except `/api/github` (50 MB).
- Document authorization previously trusted a client-supplied room id; it now checks the namespace being joined.
- The GitHub push endpoint takes a personal access token in the request body. Treat it as sensitive and do not log it.
