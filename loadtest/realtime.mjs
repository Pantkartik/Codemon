// Realtime load test: N simultaneous editors per room, R rooms, using the same y-socket.io client the app uses.
//
//   node realtime.mjs --rooms 1 --clients 20 --duration 30
//
// Rooms are the legacy ad-hoc kind (`y-<roomId>` documents, public rooms cap at 20 people, see backend/src/rooms/live.js).
// `--mode org` instead puts every client on ONE organization document (`y-org:<orgId>`), which is capped by ORG_MEMBER_LIMIT
// (default 50; raise it on the local backend to probe further).
//
// Each client types (`--typing` inserts/second into a shared Y.Text) and moves its cursor (`--cursor` awareness updates/second).
// Propagation latency = time from one client's insert to another client's observer seeing it (same machine, same clock).
// Every insert carries a timestamp + sender; each receiver records latency for edits from the other clients.
import { spawn } from "node:child_process";
import * as Y from "yjs";
import { io } from "socket.io-client";
import { SocketIOProvider } from "y-socket.io";
import { arg, api, register, summarize, runPool, sleep, BASE } from "./lib.mjs";

const rooms = Number(arg("rooms", 1));
const clients = Number(arg("clients", 10));
const duration = Number(arg("duration", 30));
const typing = Number(arg("typing", 2));
const cursor = Number(arg("cursor", 5));
const mode = arg("mode", "room");
const pidFile = arg("server-pid", ""); // optional: pid of the backend, to sample its CPU and memory
const procs = Number(arg("procs", 1)); // one Node process saturates a core; use --procs to spread the simulated clients
const child = process.argv.includes("--child");
const tag = `rt${Date.now().toString(36)}${child ? Math.random().toString(36).slice(2, 5) : ""}`;
process.setMaxListeners(0);
const total = rooms * clients;

// ---- parent mode: split rooms over several generator processes so the generator is not the bottleneck -----------------------
if (procs > 1 && !child) {
  const fsMod = await import("node:fs");
  const readServer = () => {
    if (!pidFile) return null;
    const pid = fsMod.readFileSync(pidFile, "utf8").trim();
    const stat = fsMod.readFileSync(`/proc/${pid}/stat`, "utf8").split(" ");
    return { ticks: Number(stat[13]) + Number(stat[14]), t: performance.now(), rss: Number(fsMod.readFileSync(`/proc/${pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)[1]) / 1024 };
  };
  console.log(`target ${BASE} mode=${mode} rooms=${rooms} clients/room=${clients} procs=${procs} typing=${typing}/s cursor=${cursor}/s duration=${duration}s`);
  if (mode === "org") { console.error("--procs is only supported for --mode room"); process.exit(2); }
  const per = Math.ceil(rooms / procs);
  const results = [];
  let peak = 0; const start = readServer();
  const poll = pidFile ? setInterval(() => { peak = Math.max(peak, readServer().rss); }, 500) : null;
  await Promise.all(Array.from({ length: procs }, (_, k) => new Promise((resolve) => {
    const r = Math.min(per, rooms - k * per);
    if (r <= 0) return resolve();
    const c = spawn(process.execPath, [process.argv[1], "--child", "--base", BASE, "--mode", "room", "--rooms", String(r), "--clients", String(clients), "--duration", String(duration), "--typing", String(typing), "--cursor", String(cursor), ...(pidFile ? ["--server-pid", pidFile] : [])], { stdio: ["ignore", "pipe", "inherit"] });
    let out = ""; c.stdout.on("data", (d) => { out += d; });
    c.on("close", () => { const line = out.split("\n").find((l) => l.startsWith("RESULT ")); if (line) results.push(JSON.parse(line.slice(7))); resolve(); });
  })));
  const end = readServer(); if (poll) clearInterval(poll);
  const sum = (k) => results.reduce((a, r) => a + r[k], 0);
  console.log(`connected ${sum("connected")}/${sum("total")} editors across ${results.length} generator processes (failures: ${sum("failures")})`);
  console.log(`EDIT   sent ${sum("sent")} edits, receivers saw ${sum("received")} (expected about ${sum("expected")}, delivery ${(100 * sum("received") / Math.max(1, sum("expected"))).toFixed(1)}%)`);
  console.log("  propagation latency ms: worst generator process p50/p95/p99/max =", ["p50", "p95", "p99", "max"].map((k) => Math.max(...results.map((r) => r.latency[k]))).join("/"));
  console.log(`  connect+sync ms: worst generator p50/p95/max = ${["p50", "p95", "max"].map((k) => Math.max(...results.map((r) => r.connect[k]))).join("/")}`);
  const cpus = results.map((r) => r.cpuPct).filter((v) => v != null).sort((a, b) => a - b);
  if (cpus.length) console.log(`  server: CPU ${cpus[cpus.length >> 1].toFixed(0)}% of one core during the edit phase (median of ${cpus.length} generator windows), RSS before ${start.rss.toFixed(0)} MB -> peak ${peak.toFixed(0)} MB`);
  console.log(`  achieved edit rate ${(sum("sent") / duration).toFixed(0)}/s vs ${(sum("total") * typing).toFixed(0)}/s offered (a big gap means the generators, not the server, were the limit)`);
  console.log(`  converged documents: ${results.filter((r) => r.converged).length}/${results.length} generator processes`);
  process.exit(0);
}
if (!child) console.log(`target ${BASE} mode=${mode} rooms=${rooms} clients/room=${clients} total=${total} typing=${typing}/s cursor=${cursor}/s duration=${duration}s`);

const people = await runPool(Array.from({ length: total }, (_, i) => `${tag}u${i}`), 8, register);
if (!child) console.log(`registered ${total} users`);

// ---- who edits which document --------------------------------------------------------------------------------------------
const groups = []; // { docName, members: [person], roomId? }
if (mode === "org") {
  const owner = people[0];
  const org = (await api("POST", "/api/orgs", { token: owner.token, body: { name: `RT ${tag}` } })).json;
  for (const p of people.slice(1)) {
    const r = await api("POST", `/api/orgs/${org.id}/members`, { token: owner.token, body: { username: p.username } });
    if (r.status >= 400) { console.error(`org full or add failed at ${p.username}: ${r.status} ${JSON.stringify(r.json)} (raise ORG_MEMBER_LIMIT on the local backend)`); process.exit(3); }
  }
  groups.push({ docName: `y-org:${org.id}`, members: people });
} else {
  for (let r = 0; r < rooms; r += 1) {
    const members = people.slice(r * clients, (r + 1) * clients);
    const id = `${tag}-room-${r}`;
    const created = await api("POST", "/api/room/create", { token: members[0].token, body: { id, type: "public" } });
    if (created.status >= 400) throw new Error(`room create: ${created.status} ${JSON.stringify(created.json)}`);
    groups.push({ docName: `y-${id}`, roomId: id, members });
  }
}

// ---- connect everyone ----------------------------------------------------------------------------------------------------
const latencies = []; const connectMs = []; let received = 0; let sent = 0; const failures = [];
const handles = [];
const connectOne = (group, person, index) => new Promise((resolve) => {
  const started = performance.now();
  const ydoc = new Y.Doc();
  const text = ydoc.getText("code");
  const probe = ydoc.getArray("probe"); // tiny timestamped markers; receivers measure delay on them
  const finish = (ok, why) => { if (ok) { connectMs.push(performance.now() - started); } else failures.push(`${person.username}: ${why}`); resolve(ok); };
  const joinMain = (cb) => {
    if (!group.roomId) return cb(true);
    const main = io(BASE, { auth: { token: person.token }, transports: ["websocket"], reconnection: false });
    main.on("connect_error", (e) => { failures.push(`main ${e.message}`); cb(false); });
    main.on("join-decision", (d) => cb(d.success, d.message));
    main.on("connect", () => main.emit("join-room-req", { roomId: group.roomId }));
    handles.push(() => main.close());
  };
  joinMain((ok, why) => {
    if (!ok) return finish(false, `join: ${why}`);
    const provider = new SocketIOProvider(BASE, group.docName, ydoc, {
      autoConnect: true, auth: { token: person.token, roomId: group.roomId }
    });
    provider.socket.io.opts.transports = ["websocket"];
    handles.push(() => { provider.destroy(); ydoc.destroy(); });
    provider.socket.on("connect_error", (e) => failures.push(`yjs ${e.message}`));
    probe.observe((event) => {
      event.changes.added.forEach((item) => item.content.getContent().forEach((c) => {
        if (c && c.from !== person.username) { received += 1; latencies.push(Date.now() - c.at); }
      }));
    });
    let synced = false;
    provider.on("sync", (s) => { if (s && !synced) { synced = true; finish(true); } });
    setTimeout(() => { if (!synced) finish(false, "no sync in 20s"); }, 20_000);
    person.ydoc = ydoc; person.text = text; person.probe = probe; person.provider = provider; person.index = index;
  });
});

const connectStarted = performance.now();
const all = groups.flatMap((g) => g.members.map((m, i) => ({ g, m, i })));
const ok = await runPool(all, 25, ({ g, m, i }) => connectOne(g, m, i));
const connected = ok.filter(Boolean).length;
console.log(`connected ${connected}/${total} editors in ${((performance.now() - connectStarted) / 1000).toFixed(1)}s, connect+sync ms`, summarize(connectMs));
if (failures.length) console.log(`  ${failures.length} failures, first: ${failures.slice(0, 3).join(" | ")}`);

// ---- sample the server process ---------------------------------------------------------------------------------------------
import fs from "node:fs";
const readProc = () => {
  if (!pidFile) return null;
  const pid = fs.readFileSync(pidFile, "utf8").trim();
  const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(" ");
  const rss = Number(fs.readFileSync(`/proc/${pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)[1]) / 1024;
  return { cpuTicks: Number(stat[13]) + Number(stat[14]), rssMb: rss, t: performance.now() };
};
const before = readProc();
let peakRss = before?.rssMb ?? 0;
const rssTimer = pidFile ? setInterval(() => { peakRss = Math.max(peakRss, readProc().rssMb); }, 500) : null;

// ---- edit -----------------------------------------------------------------------------------------------------------------
latencies.length = 0; received = 0;
const live = all.filter(({ m }) => m.provider);
const stopAt = Date.now() + duration * 1000;
const timers = [];
for (const { m } of live) {
  const awareness = m.provider.awareness;
  awareness.setLocalStateField("user", { name: m.username });
  const jitter = Math.random() * 1000;
  timers.push(setTimeout(() => {
    if (typing > 0) timers.push(setInterval(() => {
      if (Date.now() > stopAt) return;
      m.ydoc.transact(() => {
        m.text.insert(m.text.length, "x");
        m.probe.push([{ from: m.username, at: Date.now() }]);
        if (m.probe.length > 50) m.probe.delete(0, m.probe.length - 50); // keep the doc from growing without bound
      });
      sent += 1;
    }, 1000 / typing));
    if (cursor > 0) timers.push(setInterval(() => {
      if (Date.now() > stopAt) return;
      awareness.setLocalStateField("cursor", { line: Math.floor(Math.random() * 100), col: Math.floor(Math.random() * 80) });
    }, 1000 / cursor));
  }, jitter));
}
await sleep(duration * 1000 + 1500);
timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
await sleep(1500); // let in-flight updates land

const after = readProc();
if (rssTimer) clearInterval(rssTimer);
const expected = sent * (groups[0].members.length - 1); // approximate: every edit goes to every other editor in its group
const groupConverged = groups.map((g) => { const lens = g.members.filter((m) => m.text).map((m) => m.text.length); return lens.length > 0 && Math.min(...lens) === Math.max(...lens); });
const convergedGroups = groupConverged.filter(Boolean).length;
console.log(`EDIT   sent ${sent} edits, receivers saw ${received} (expected about ${expected}, delivery ${(100 * received / Math.max(1, expected)).toFixed(1)}%)`);
console.log("  propagation latency ms", summarize(latencies));
if (before && after) {
  const cpuSec = (after.cpuTicks - before.cpuTicks) / 100; // clock ticks, USER_HZ = 100
  const wall = (after.t - before.t) / 1000;
  console.log(`  server: CPU ${(100 * cpuSec / wall).toFixed(0)}% of one core during the edit phase, RSS ${before.rssMb.toFixed(0)} MB before -> peak ${peakRss.toFixed(0)} MB`);
}
console.log(`  documents where every editor ended with identical text: ${convergedGroups}/${groups.length}`);
if (child) console.log("RESULT " + JSON.stringify({ total, connected, failures: failures.length, sent, received, expected, latency: summarize(latencies), connect: summarize(connectMs), converged: convergedGroups === groups.length, cpuPct: before && after ? 100 * ((after.cpuTicks - before.cpuTicks) / 100) / ((after.t - before.t) / 1000) : null, peakRss }));
handles.forEach((close) => { try { close(); } catch { /* ignore */ } });
setTimeout(() => process.exit(0), 500);
