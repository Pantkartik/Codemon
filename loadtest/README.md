# Codemon load tests

Repeatable local load tests. **Run them against a local backend and a scratch database only.** `lib.mjs` refuses any
non-loopback `--base` unless `ALLOW_REMOTE_LOADTEST=yes`, and none of these scripts should ever point at production or at a
shared Supabase project: they create thousands of users and rooms.

## Setup

```bash
# 1. a throwaway PostgreSQL (any local instance works)
createdb codemon_loadtest

# 2. backend with a scratch DB. TRUST_PROXY=1 lets each virtual client present its own X-Forwarded-For,
#    otherwise the per-IP login/register limits (30 / 10 per window) stop the test after a few requests.
cd backend
DATABASE_URL=postgresql://localhost/codemon_loadtest DATABASE_SSL=disable JWT_SECRET=<32+ random chars> \
TRUST_PROXY=1 AUTO_MIGRATE=true ORG_MEMBER_LIMIT=400 PORT=3100 node server.js

# 3. tools
cd ../loadtest && npm install
```

For comparable numbers pin the server to one core and the generators to the others
(`taskset -c 0 node server.js`, `taskset -c 1,2,3 node ...`). Without pinning, generator and server compete for CPU.

## HTTP: sign-in and browse

```bash
node http.mjs --users 50 --concurrency 50 --duration 20 --logins 60
```

Phase 1 signs in `--logins` times (Argon2id, CPU bound). Phase 2 has every virtual user loop over the dashboard reads
(get-me, orgs, projects, bugs, timeline, members, notification count, rooms). Prints requests/s and p50/p95/p99 per endpoint.
Add `DATABASE_POOL_MAX=1` to the server to mimic a Vercel instance. Access tokens live 10 minutes: keep `--duration` below that.

## Realtime: simultaneous editors

```bash
# 500 editors: 25 rooms of 20 (the public-room cap), 3 generator processes, 1 edit/s + 1 cursor move/s each
node realtime.mjs --rooms 25 --clients 20 --procs 3 --typing 1 --cursor 1 --duration 20 --server-pid <pid-file>

# one shared document (organization workspace; needs ORG_MEMBER_LIMIT >= clients). Single generator process only.
node realtime.mjs --mode org --clients 50 --duration 20
```

Uses the app's own `y-socket.io` client. Reports connect+sync time, delivery ratio, edit-to-peer propagation latency,
whether all editors in each room ended with identical text, and (with `--server-pid`, a file holding the backend PID, Linux only)
server CPU and RSS. If "achieved edit rate" is far below "offered", the generators were saturated; use more `--procs`
or treat the latencies as a lower bound.

## Query plans

```bash
createdb codemon_explain
cd backend && DATABASE_URL=postgresql://localhost/codemon_explain DATABASE_SSL=disable npm run migrate && cd ..
psql codemon_explain -f loadtest/seed-explain.sql   # ~40k bugs, ~300k timeline events, 30k notifications
psql codemon_explain -f loadtest/explain.sql
```

`query-count.mjs` counts SQL statements per endpoint from the PostgreSQL log (`alter database ... set log_statement='all'`,
set `PG_LOG` to the log file).
