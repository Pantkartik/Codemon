# Projects, teams and the collaboration workspace

Design note for the work layered on organizations. It is delivered in four phases, one pull request each. This file is updated with every phase; the status table says what exists now.

| Phase | Scope | Status |
|---|---|---|
| 1 | Projects, teams, project and team roles, permission model, project history log | merged |
| 2 | Milestones per project, progress computed from linked work | this change |
| 3 | Bug tracker: Code Tester role, reports, comments with @mentions, assignment requests and approval | planned |
| 4 | Project timeline with filters, reading the history log | planned |

## Who is this for, and how will we know it works

Users: students working in project groups and the faculty or admins who set them up. The alternative they have today is a chat group plus a spreadsheet. Codemon's difference is that access, history and the live editor share one identity and one permission model.

Success is measured by scenarios that must pass end to end, not by feature count:

1. An admin creates a project and a team, assigns the team, and a plain member on that team can open the project but cannot edit it. (phase 1, covered by tests)
2. A person in another organization, even an owner there, gets 404 for every project and team id, through either path. (phase 1)
3. A tester files a bug, a member comments with an @mention, an admin approves an assignment, and the timeline shows all three. (phases 3 and 4)

## Data model (migration 003)

```mermaid
erDiagram
  organizations ||--o{ projects : has
  organizations ||--o{ teams : has
  projects ||--o{ project_members : has
  projects ||--o{ project_teams : has
  teams ||--o{ project_teams : assigned
  teams ||--o{ team_members : has
  projects ||--o{ project_events : logs
  memberships ||--o{ project_members : "must be org member"
  memberships ||--o{ team_members : "must be org member"
  projects { uuid id PK
             uuid org_id FK
             text key "unique per org, e.g. CDM"
             text name
             text status "active | archived" }
  project_members { uuid project_id PK
             uuid user_id PK
             text role "lead | contributor | viewer" }
  teams { uuid id PK
          uuid org_id FK
          text name "unique per org, case-insensitive" }
  team_members { uuid team_id PK
          uuid user_id PK
          text role "lead | member" }
  project_teams { uuid project_id PK
          uuid team_id PK
          text role "contributor | viewer" }
  project_events { bigint id PK
          uuid project_id FK
          uuid actor_id
          text type
          jsonb payload }
```

Decisions and why:

- **Composite foreign keys carry `org_id`.** `project_teams (team_id, org_id) -> teams (id, org_id)` and `project_members (org_id, user_id) -> memberships (org_id, user_id)`. A team from organization B cannot be assigned to a project in organization A, and only organization members can hold roles, even if application code is wrong. Removing someone from the organization cascades through all their team and project rows. `test/collab-schema.test.js` proves each of these directly with SQL.
- **Append-only `project_events`, written in the same transaction as the change.** The history cannot disagree with the data, and the phase 4 timeline becomes a filtered read instead of a reconstruction. Trade-off: every write path must remember to record an event; the repository methods take the event as an argument so it is hard to forget.
- **Project key (`CDM`)** is immutable and unique per organization. It gives bugs and milestones short human ids later (`CDM-12`).
- **Archive, not delete.** History must survive. Hard delete is deferred.
- **Keyset pagination** (`created_at desc, id desc`) for projects and teams, `id desc` for events. `created_at` is `timestamptz(3)` so a cursor round-trips through a JavaScript Date exactly. Member lists are bounded by the 50-member organization limit and are not paginated.
- **Row Level Security** is enabled on every new table, as for existing ones.

## Permission model

Implemented in `backend/src/collab/access.js`; the tables there are the single source of truth.

Layers, evaluated in order:

1. **Organization membership.** Not a member means the organization does not exist (404), for every route below.
2. **Org owner and admin** hold an implicit `lead` role on every project in their organization and manage all teams.
3. **Everyone else** needs an explicit grant: a direct project role, a team assigned to the project, or both. The effective role is the highest of them. A team can grant `contributor` or `viewer`, never `lead`: leadership is a named, accountable person.

| Action | Who |
|---|---|
| Create project; create, rename, delete team | org owner, admin |
| See a project, its people, teams and history | anyone with an effective project role, and org admins |
| Edit project, archive/restore, manage people, assign teams | project lead (includes org admins) |
| Add or remove team members | org admin, or that team's lead (leads may not appoint or remove other leads) |
| Appoint or change a team lead or role | org admin |
| Leave a team or a project yourself | the person themselves |
| Any write on an archived project | rejected (409) except restore |

Visibility choice: a project is **private to its participants and org admins**. A member with no grant sees neither the project nor its existence (404). This is the least-privilege default; a per-project "visible to the whole organization" switch is a small later addition if wanted.

Why not simply reuse the org role: a student can be an org `member` yet lead one project, and an org `admin` should not have to be added to every project to oversee it. Two levels (org role, project role) with a fixed derivation rule keeps this explainable on one page.

### How the rules are enforced

- Every route authenticates (`requireActiveSession`), and the acting user is read only from the verified token. Request bodies and URLs name *targets*, never the actor. A test posts `createdBy`, `userId` and `actorId` in a body and asserts they are ignored.
- Every repository query is scoped by `(org_id, id)`. An id from another organization is "not found" even for someone who is an admin elsewhere. `test/collab-isolation.test.js` exercises every service method with an outsider, from both the foreign and the home path.
- A person named as a target (adding a project or team member) must already be a member of the organization; checked in the service and again by the foreign keys.
- Write endpoints share a per-user budget (60 per minute) and project or team creation has a stricter one (20 per hour). In memory and per process, like the existing limiter: use a shared store behind multiple instances.
- Soft caps per organization (200 projects, 50 teams, configurable) guard against runaway creation. They are count-then-insert, so concurrent creates can overshoot slightly; the 50-member limit remains the atomic hard limit.
- No new socket events exist in this phase, so there is nothing new to authorize on the realtime path. Project-scoped editor documents are deferred; when added they will authorize through the same `effectiveProjectRole`.

## Milestones (phase 2, migration 004)

A milestone belongs to one project: title, description, optional due date, status `open` or `closed`. Its work is a checklist of tasks.

Decisions and why:

- **Progress is computed, never stored.** `done tasks / total tasks`, floored to a percent, from two counters read in the same query as the milestone. Nothing can drift or need a recount. A milestone with no tasks shows 0%, because "nothing to do" is not "done". Phase 3 adds a nullable milestone link on bugs, and the same two counters will also count resolved bugs.
- **A checklist, not a task tracker.** Tasks have a title and a done flag, nothing else (no assignee, priority or comments). That is the smallest thing that gives progress real meaning; the bug tracker is where rich work items live. Cut on purpose: dependencies, sub-tasks, drag ordering.
- **Overdue is derived**: open and due date before today (UTC). Closed milestones are never overdue. The due date is a calendar `date` read back as text, so it never shifts with a time zone.
- **Closing is the lead's judgement.** A milestone can be closed with unfinished tasks (the history records the percent at that moment). A closed milestone freezes its checklist until reopened.
- **Same integrity rules as phase 1**: composite foreign keys carry `org_id`; tasks are only reachable through their milestone, which is only reachable through its project, so a milestone id used under another project or organization is "not found".

| Action | Who |
|---|---|
| View milestones and tasks | anyone with project access |
| Create, edit, close, reopen, delete a milestone | project lead (includes org admins) |
| Add, tick, rename, remove tasks | project lead or contributor |
| Any write when the project is archived | rejected (409); closed milestone also rejects task edits (409) |

Every change writes a `milestone.*` or `task.*` entry to `project_events` in the same transaction, ready for the timeline.

API (under `/api/orgs/:orgId/projects/:projectId/milestones`): `GET ?status=open|closed|all` (paginated), `POST`, `GET/PATCH/DELETE /:id`, `POST /:id/close`, `POST /:id/reopen`, `GET/POST /:id/tasks`, `PATCH/DELETE /:id/tasks/:taskId` (`{ title?, done? }`). Soft caps: 100 milestones per project, 100 tasks per milestone.

## Timeline (phase 4)

The Timeline tab reads the append-only `project_events` log that every phase already writes in the same transaction as the change, so nothing new is stored and history cannot drift from reality. It shows the milestone schedule (due dates, overdue and progress, computed) above the history grouped by UTC day.

`GET /projects/:id/events` gains filters, all optional and applied after the access check, so they can only narrow what the caller may already read: `category` (`project`, `people`, `milestones`, `bugs`; matched by event type prefix), `actorId`, `from` and `to` (`YYYY-MM-DD`, UTC, both days inclusive). Paging is still keyset on the event id, so filtered pages have no gaps or repeats.

Deferred: a Gantt-style graphical timeline, per-bug or per-milestone filters on the project page, and exporting history.

## API

All under `/api/orgs/:orgId`, `Authorization: Bearer <token>`, errors `{ code, message }`. Lists return `{ items, nextCursor }` and accept `limit` (default 25, max 100) and `cursor`.

| Method and path | Purpose |
|---|---|
| `GET /projects?status=active\|archived\|all` | Projects the caller can see |
| `POST /projects` | `{ name, key, description }` (org admin) |
| `GET /projects/:id`, `PATCH /projects/:id` | Detail with `myRole`; edit name or description (lead) |
| `POST /projects/:id/archive`, `/unarchive` | Lead |
| `GET /projects/:id/events?before=&category=&actorId=&from=&to=` | History, newest first, filterable |
| `GET/POST /projects/:id/members`, `PATCH/DELETE .../members/:userId` | `{ userId, role }` |
| `GET/POST /projects/:id/teams`, `PATCH/DELETE .../teams/:teamId` | `{ teamId, role }` |
| `GET/POST /teams`, `GET/PATCH/DELETE /teams/:id` | Team directory (any member reads; org admin writes) |
| `GET/POST /teams/:id/members`, `PATCH/DELETE .../members/:userId` | Roster |

## UI

The organization page gains Overview, Projects and Teams tabs in the existing visual style. Controls are shown only when the server would allow them (`features/collab/permissions.js`, tested), but the server remains the authority.

## Deliberately deferred

- Project-scoped editor documents and any realtime on these pages.
- Custom roles, project templates, per-project visibility switch, hard delete.
- Logging organization-level removals (a person removed from the org) into each project's history; the grants disappear, but the history line does not yet.
- Notifications (arrive with @mentions in phase 3).
- Code Tester role: added in phase 3 as a project role, with an org-wide variant if needed.

## Testing

`cd backend && npm test` runs everything against the in-memory repository. With `TEST_DATABASE_URL` set to a disposable PostgreSQL, the same service tests also run against the SQL repository, plus `collab-schema.test.js`. The memory repository is the executable specification; each behaviour is asserted on both.
