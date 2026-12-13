// Counts the SQL statements each endpoint runs, by reading the local PostgreSQL log. Needs log_statement=all on the scratch DB and its log path in LOG.
import { api, register, sleep } from "./lib.mjs";
import fs from "node:fs";
const LOG = process.env.PG_LOG ?? "/tmp/pg/log";
const count = () => fs.readFileSync(LOG, "utf8").split("\n").filter((l) => /LOG:\s+(execute|statement)/.test(l)).length;
const u = await register("qc" + Date.now().toString(36));
const org = (await api("POST", "/api/orgs", { token: u.token, body: { name: "QC org" + Date.now() } })).json;
const pr = (await api("POST", `/api/orgs/${org.id}/projects`, { token: u.token, body: { name: "QC project", key: "QC" } })).json;
await api("POST", `/api/orgs/${org.id}/projects/${pr.id}/bugs`, { token: u.token, body: { title: "A bug title", type: "functional", severity: "low", steps: "s", expected: "e", actual: "a" } });
await sleep(300);
for (const [name, path] of [["get-me", "/api/auth/get-me"], ["orgs", "/api/orgs"], ["org detail", `/api/orgs/${org.id}`], ["members", `/api/orgs/${org.id}/members`], ["projects", `/api/orgs/${org.id}/projects`], ["project detail", `/api/orgs/${org.id}/projects/${pr.id}`], ["bugs", `/api/orgs/${org.id}/projects/${pr.id}/bugs`], ["timeline", `/api/orgs/${org.id}/projects/${pr.id}/events`], ["notif count", "/api/notifications/unread-count"], ["rooms", "/api/rooms"]]) {
  await sleep(200); const a = count();
  const r = await api("GET", path, { token: u.token }); await sleep(200);
  console.log(name.padEnd(15), r.status, "SQL statements:", count() - a);
}
