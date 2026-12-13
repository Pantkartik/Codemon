// HTTP load test: sign-in cost and a "browse" loop (what the dashboard calls after login).
//
//   node http.mjs --users 50 --concurrency 50 --duration 20
//
// Phase 1 (login): `--logins N` sign-ins at `--concurrency`, each from its own X-Forwarded-For. Argon2id is CPU-bound, so this
//   is the expected first bottleneck for sign-in storms.
// Phase 2 (browse): every virtual user repeatedly calls get-me, orgs, projects, bugs, notifications, rooms for `--duration`
//   seconds with `--think` ms between calls. Access tokens live 10 minutes by default, so keep --duration well below that.
import { arg, api, register, summarize, runPool, sleep, BASE } from "./lib.mjs";

const users = Number(arg("users", 50));
const concurrency = Number(arg("concurrency", users));
const duration = Number(arg("duration", 20));
const think = Number(arg("think", 0));
const logins = Number(arg("logins", 100));
const tag = `lt${Date.now().toString(36)}`;

console.log(`target ${BASE}  users=${users} concurrency=${concurrency} duration=${duration}s think=${think}ms`);

// ---- setup: users, one org + project + a few bugs for the first user, everyone else is a member -------------------------
const t0 = performance.now();
const people = await runPool(Array.from({ length: users }, (_, i) => `${tag}u${i}`), 8, register);
console.log(`registered ${users} users in ${((performance.now() - t0) / 1000).toFixed(1)}s (${(users / ((performance.now() - t0) / 1000)).toFixed(1)}/s, includes Argon2 hashing)`);
const owner = people[0];
const org = (await api("POST", "/api/orgs", { token: owner.token, body: { name: `Load ${tag}` } })).json;
const project = (await api("POST", `/api/orgs/${org.id}/projects`, { token: owner.token, body: { name: "Load project", key: "LT" } })).json;
// Projects are private to participants, so every virtual user is added to the org and the project. Project writes are rate
// limited to 60/min per caller, so back off on 429.
const withRetry = async (fn) => { for (;;) { const r = await fn(); if (r.status !== 429) return r; await sleep(1000); } };
for (const p of people.slice(1)) {
  await api("POST", `/api/orgs/${org.id}/members`, { token: owner.token, body: { username: p.username } });
  await withRetry(() => api("POST", `/api/orgs/${org.id}/projects/${project.id}/members`, { token: owner.token, body: { userId: p.userId } }));
}
for (let i = 0; i < 25; i += 1) await api("POST", `/api/orgs/${org.id}/projects/${project.id}/bugs`, { token: owner.token, body: { title: `Bug ${i}`, description: "x".repeat(200) } });
console.log(`setup ok: org ${org.id}, project ${project.id}`);

// ---- phase 1: sign-in throughput -----------------------------------------------------------------------------------------
{
  const lat = []; let bad = 0;
  const started = performance.now();
  await runPool(Array.from({ length: logins }, (_, i) => people[i % people.length]), concurrency, async (p) => {
    const r = await api("POST", "/api/auth/login", { body: { identifier: p.username, password: "load-test-password-1" } });
    r.status === 200 ? lat.push(r.ms) : (bad += 1);
  });
  const secs = (performance.now() - started) / 1000;
  console.log(`LOGIN  ${logins} sign-ins @ concurrency ${concurrency}: ${(logins / secs).toFixed(1)}/s, errors ${bad}, latency ms`, summarize(lat));
}

// ---- phase 2: browse loop ------------------------------------------------------------------------------------------------
const calls = (p) => [
  ["get-me", "GET", "/api/auth/get-me"],
  ["orgs", "GET", "/api/orgs"],
  ["projects", "GET", `/api/orgs/${org.id}/projects`],
  ["bugs", "GET", `/api/orgs/${org.id}/projects/${project.id}/bugs`],
  ["timeline", "GET", `/api/orgs/${org.id}/projects/${project.id}/events`],
  ["members", "GET", `/api/orgs/${org.id}/members`],
  ["notif-count", "GET", "/api/notifications/unread-count"],
  ["rooms", "GET", "/api/rooms"]
].map(([name, m, path]) => ({ name, m, path, token: p.token }));

const perCall = new Map(); const errors = new Map(); let total = 0; let bytes = 0;
const deadline = performance.now() + duration * 1000;
const active = people.slice(0, concurrency);
const started = performance.now();
await Promise.all(active.map(async (p, idx) => {
  await sleep((idx / active.length) * 500); // spread the start a little
  while (performance.now() < deadline) {
    for (const c of calls(p)) {
      const r = await api(c.m, c.path, { token: c.token });
      total += 1; bytes += r.bytes;
      if (r.status !== 200) { const k = `${c.name} ${r.status}`; errors.set(k, (errors.get(k) ?? 0) + 1); continue; }
      if (!perCall.has(c.name)) perCall.set(c.name, []);
      perCall.get(c.name).push(r.ms);
      if (think) await sleep(think);
    }
  }
}));
const secs = (performance.now() - started) / 1000;
console.log(`BROWSE ${active.length} concurrent users, ${total} requests in ${secs.toFixed(1)}s = ${(total / secs).toFixed(0)} req/s, ${(bytes / total).toFixed(0)} bytes avg, errors: ${errors.size ? JSON.stringify([...errors]) : 0}`);
const all = [...perCall.values()].flat();
console.log("  all   ", summarize(all));
for (const [name, v] of perCall) console.log(`  ${name.padEnd(12)}`, summarize(v));
