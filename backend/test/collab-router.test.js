import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createCollabRouter, createNotificationRouter } from "../src/collab/router.js";
import { createCollabService } from "../src/collab/service.js";
import { createMemoryCollabRepository } from "../src/collab/repository.memory.js";
import { setup } from "./helpers.js";

async function boot(limits) {
    const base = setup();
    const collab = createCollabService({
        repo: createMemoryCollabRepository(),
        getOrgMembership: (orgId, userId) => base.repo.getMembership(orgId, userId),
        listOrgMembers: (orgId) => base.repo.listMembers(orgId),
        orgEvents: base.service.events
    });
    const app = express();
    app.use(express.json({ limit: "100kb" }));
    const requireAuth = (req, res, next) => {
        const name = req.get("x-test-user");
        if (!name) return res.status(401).json({ message: "Sign in to continue." });
        req.authUser = { userId: `u-${name}`, username: name };
        next();
    };
    // Same shape as server.js: collab first, then everything else under /api/orgs.
    app.use("/api/orgs", createCollabRouter({ service: collab, requireAuth, limits, isValidId: (v) => /^[\w-]+$/.test(v) }));
    app.use("/api/notifications", createNotificationRouter({ service: collab, requireAuth, limits, isValidId: (v) => /^[\w-]+$/.test(v) }));
    app.use("/api/orgs", (req, res) => res.status(404).json({ code: "fallthrough" }));
    const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const call = async (as, method, path, body, raw) => {
        const url = path.startsWith("@") ? `/api/notifications${path.slice(1)}` : `/api/orgs${path}`;
        const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
            method,
            headers: { "content-type": "application/json", ...(as ? { "x-test-user": as } : {}) },
            body: raw ?? (body ? JSON.stringify(body) : undefined)
        });
        return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
    };
    return { call, base, close: () => server.close() };
}

async function seed(ctx) {
    const { base, call } = ctx;
    for (const n of ["alice", "bob", "eve"]) base.register(n);
    const org = await base.service.createOrg({ userId: "u-alice", username: "alice" }, "Router Lab");
    await base.service.addMember({ userId: "u-alice", username: "alice" }, org.id, "bob");
    return org;
}

test("every collab route requires authentication; other org paths are left alone", async () => {
    const ctx = await boot();
    const org = await seed(ctx);
    assert.equal((await ctx.call(null, "GET", `/${org.id}/projects`)).status, 401);
    assert.equal((await ctx.call(null, "POST", `/${org.id}/projects`, { name: "Nope nope", key: "NOP" })).status, 401);
    assert.equal((await ctx.call(null, "GET", `/${org.id}/teams`)).status, 401);
    assert.equal((await ctx.call(null, "DELETE", `/${org.id}/projects/x/members/y`)).status, 401);
    // Paths this router does not own fall through untouched (and unauthenticated here, since the org router owns them).
    assert.equal((await ctx.call(null, "GET", `/${org.id}/members`)).body.code, "fallthrough");
    ctx.close();
});

test("full flow over HTTP: project, team, assignment, access, archive", async () => {
    const ctx = await boot();
    const { call } = ctx;
    const org = await seed(ctx);
    const created = await call("alice", "POST", `/${org.id}/projects`, { name: "Realtime engine", key: "rte" });
    assert.equal(created.status, 201);
    const pid = created.body.id;

    assert.equal((await call("bob", "GET", `/${org.id}/projects/${pid}`)).status, 404);
    assert.equal((await call("bob", "GET", `/${org.id}/projects`)).body.items.length, 0);

    const team = (await call("alice", "POST", `/${org.id}/teams`, { name: "Editors" })).body;
    assert.equal((await call("alice", "POST", `/${org.id}/teams/${team.id}/members`, { userId: "u-bob" })).status, 201);
    assert.equal((await call("alice", "POST", `/${org.id}/projects/${pid}/teams`, { teamId: team.id, role: "viewer" })).status, 201);

    assert.equal((await call("bob", "GET", `/${org.id}/projects/${pid}`)).body.myRole, "viewer");
    assert.equal((await call("bob", "PATCH", `/${org.id}/projects/${pid}`, { name: "Hacked name" })).status, 403);
    assert.equal((await call("bob", "POST", `/${org.id}/projects/${pid}/archive`)).status, 403);
    assert.equal((await call("bob", "GET", `/${org.id}/projects/${pid}/members`)).body.length, 1);

    assert.equal((await call("alice", "POST", `/${org.id}/projects/${pid}/archive`)).body.status, "archived");
    assert.equal((await call("alice", "PATCH", `/${org.id}/projects/${pid}`, { name: "Still locked" })).body.code, "project_archived");
    ctx.close();
});

test("the acting user always comes from the session, never from the request", async () => {
    const ctx = await boot();
    const { call } = ctx;
    const org = await seed(ctx);
    // Identity fields smuggled into the body are ignored: the creator is alice, the lead on record is alice.
    const created = await call("alice", "POST", `/${org.id}/projects`, {
        name: "Spoof test", key: "SPF", createdBy: "u-eve", userId: "u-eve", actorId: "u-eve", role: "lead", orgId: "other"
    });
    assert.equal(created.status, 201);
    const members = (await call("alice", "GET", `/${org.id}/projects/${created.body.id}/members`)).body;
    assert.deepEqual(members.map((m) => m.userId), ["u-alice"]);
    // An unprivileged caller cannot act as someone else via headers or body either.
    const asBob = await call("bob", "POST", `/${org.id}/projects`, { name: "Bob wants in", key: "BOB", userId: "u-alice", actorId: "u-alice" });
    assert.equal(asBob.status, 403);
    // Events record alice, not the spoofed id.
    const events = (await call("alice", "GET", `/${org.id}/projects/${created.body.id}/events`)).body.items;
    assert.equal(events[0].actorId, "u-alice");
    ctx.close();
});

test("bad input: malformed ids and JSON, wrong types, cursors", async () => {
    const ctx = await boot();
    const { call } = ctx;
    const org = await seed(ctx);
    assert.equal((await call("alice", "GET", `/not%20an%20id!/projects`)).status, 404);
    assert.equal((await call("alice", "GET", `/${org.id}/projects/bad%20id`)).status, 404);
    assert.equal((await call("alice", "POST", `/${org.id}/projects`, null, "{not json")).status, 400);
    assert.equal((await call("alice", "POST", `/${org.id}/projects`, { name: 12345, key: ["A"] })).status, 400);
    assert.equal((await call("alice", "GET", `/${org.id}/projects?cursor=garbage`)).status, 400);
    assert.equal((await call("alice", "GET", `/${org.id}/projects?limit=-1`)).status, 400);
    assert.equal((await call("alice", "GET", `/${org.id}/projects?limit=1&limit=2`)).status, 400);
    assert.equal((await call("alice", "GET", `/${org.id}/projects?status[]=x`)).status, 400);
    ctx.close();
});

test("write endpoints are rate limited per user", async () => {
    const ctx = await boot({ write: 5, create: 100 });
    const { call } = ctx;
    const org = await seed(ctx);
    for (let i = 0; i < 5; i += 1) assert.equal((await call("alice", "POST", `/${org.id}/teams`, { name: `Team ${i}` })).status, 201);
    const blocked = await call("alice", "POST", `/${org.id}/teams`, { name: "One too many" });
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get("retry-after"));
    // Another user has their own budget, and reads are never limited.
    assert.equal((await call("bob", "POST", `/${org.id}/teams`, { name: "Bob team" })).status, 403);
    assert.equal((await call("alice", "GET", `/${org.id}/teams`)).status, 200);
    ctx.close();
});

test("project and team creation have a tighter hourly limit", async () => {
    const ctx = await boot({ write: 1000, create: 3 });
    const { call } = ctx;
    const org = await seed(ctx);
    for (let i = 0; i < 3; i += 1) assert.equal((await call("alice", "POST", `/${org.id}/projects`, { name: `Project ${i}`, key: `K${i}` })).status, 201);
    assert.equal((await call("alice", "POST", `/${org.id}/projects`, { name: "Project 9", key: "K9" })).status, 429);
    ctx.close();
});

test("milestone routes: lead plans, contributor ticks tasks, viewer reads, spoofed ids are ignored", async () => {
    const ctx = await boot();
    const { call } = ctx;
    const org = await seed(ctx);
    await ctx.base.service.addMember({ userId: "u-alice", username: "alice" }, org.id, "eve");
    const pid = (await call("alice", "POST", `/${org.id}/projects`, { name: "Milestone host", key: "MSH" })).body.id;
    await call("alice", "POST", `/${org.id}/projects/${pid}/members`, { userId: "u-bob", role: "contributor" });
    await call("alice", "POST", `/${org.id}/projects/${pid}/members`, { userId: "u-eve", role: "viewer" });
    const base = `/${org.id}/projects/${pid}/milestones`;

    const created = await call("alice", "POST", base, { title: "Beta", dueDate: "2026-12-01", createdBy: "u-eve" });
    assert.equal(created.status, 201);
    const mid = created.body.id;
    assert.equal((await call("bob", "POST", base, { title: "Bob plans" })).status, 403);
    assert.equal((await call("bob", "POST", `${base}/${mid}/tasks`, { title: "Write docs" })).status, 201);
    const tid = (await call("bob", "GET", `${base}/${mid}/tasks`)).body[0].id;
    assert.equal((await call("bob", "PATCH", `${base}/${mid}/tasks/${tid}`, { done: true })).body.done, true);
    assert.equal((await call("eve", "PATCH", `${base}/${mid}/tasks/${tid}`, { done: false })).status, 403);
    assert.equal((await call("eve", "GET", `${base}/${mid}`)).body.progress.percent, 100);
    assert.equal((await call("alice", "POST", `${base}/${mid}/close`)).body.status, "closed");
    assert.equal((await call("bob", "POST", `${base}/${mid}/tasks`, { title: "Too late" })).body.code, "milestone_closed");
    assert.equal((await call("alice", "DELETE", `${base}/${mid}`)).status, 200);
    assert.equal((await call("alice", "GET", `${base}/${mid}`)).status, 404);
    assert.equal((await call("alice", "GET", `${base}/bad%20id`)).status, 404);
    assert.equal((await call(null, "GET", base)).status, 401);
    assert.equal((await call("alice", "POST", base, { title: "Bad date", dueDate: "2026-13-40" })).status, 400);
    ctx.close();
});

const REPORT = {
    title: "Cursor jumps on reconnect", type: "functional", severity: "high",
    steps: "1. Open\n2. Reconnect", expected: "Stays put", actual: "Jumps to line 1"
};

test("bug routes: tester files, contributor requests, lead approves, mention notifies", async () => {
    const ctx = await boot();
    const { call } = ctx;
    const org = await seed(ctx);
    for (const n of ["tess", "dee"]) ctx.base.register(n);
    const add = (n) => ctx.base.service.addMember({ userId: "u-alice", username: "alice" }, org.id, n);
    await add("tess"); await add("dee");
    const pid = (await call("alice", "POST", `/${org.id}/projects`, { name: "Bug host", key: "BGH" })).body.id;
    const grant = (user, role) => call("alice", "POST", `/${org.id}/projects/${pid}/members`, { userId: `u-${user}`, role });
    assert.equal((await grant("tess", "tester")).status, 201);
    await grant("bob", "contributor");
    const base = `/${org.id}/projects/${pid}`;

    assert.equal((await call(null, "GET", `${base}/bugs`)).status, 401);
    assert.equal((await call("bob", "POST", `${base}/bugs`, { ...REPORT, reporter: "u-alice", reporterId: "u-alice" })).status, 201); // contributors file too
    const filed = await call("tess", "POST", `${base}/bugs`, { ...REPORT, reporterId: "u-alice", status: "closed", resolverId: "u-bob" });
    assert.equal(filed.status, 201);
    assert.equal(filed.body.key, "BGH-2");
    assert.equal(filed.body.reporter.id, "u-tess");     // identity comes from the session
    assert.equal(filed.body.status, "open");             // status and resolver cannot be injected
    assert.equal(filed.body.resolver, null);
    assert.equal((await call("dee", "POST", `${base}/bugs`, REPORT)).status, 404);
    assert.equal((await call("tess", "POST", `${base}/bugs`, { ...REPORT, type: "meh" })).status, 400);

    const bugPath = `${base}/bugs/${filed.body.id}`;
    const asked = await call("bob", "POST", `${bugPath}/requests`, { message: "mine" });
    assert.equal(asked.status, 201);
    assert.equal((await call("tess", "POST", `${bugPath}/requests`, {})).status, 403);
    assert.equal((await call("bob", "POST", `${bugPath}/requests/${asked.body.id}/decision`, { decision: "approve" })).status, 403);
    const approved = await call("alice", "POST", `${bugPath}/requests/${asked.body.id}/decision`, { decision: "approve" });
    assert.equal(approved.body.bug.resolver.name, "bob");
    assert.equal((await call("alice", "POST", `${bugPath}/requests/${asked.body.id}/decision`, { decision: "approve" })).body.code, "request_decided");

    assert.equal((await call("bob", "POST", `${bugPath}/comments`, { body: "ping @alice and @dee" })).body.mentioned.length, 1);
    assert.equal((await call("alice", "GET", "@/unread-count")).body.unread, 1);
    const list = (await call("alice", "GET", "@/")).body.items;
    assert.equal(list[0].bugKey, "BGH-2");
    assert.equal((await call("dee", "GET", "@/")).body.items.length, 0);
    assert.equal((await call("bob", "POST", "@/read", { ids: [list[0].id] })).body.marked, 0);   // not bob's
    assert.equal((await call("alice", "POST", "@/read", { ids: [list[0].id] })).body.marked, 1);
    assert.equal((await call("alice", "POST", "@/read", {})).status, 400);
    assert.equal((await call(null, "GET", "@/")).status, 401);
    assert.equal((await call("tess", "POST", `${bugPath}/status`, { status: "triaged" })).status, 403);
    assert.equal((await call("alice", "POST", `${bugPath}/status`, { status: "triaged" })).body.status, "triaged");
    assert.equal((await call("alice", "GET", `${bugPath}/history`)).body.items.length >= 4, true);
    assert.equal((await call("alice", "GET", `${bugPath}/nope`)).status, 404);
    assert.equal((await call("alice", "GET", `${base}/bugs/bad%20id`)).status, 404);
    ctx.close();
});

test("bug reports have their own hourly limit", async () => {
    const ctx = await boot({ write: 1000, create: 1000, bugReport: 2 });
    const { call } = ctx;
    const org = await seed(ctx);
    const pid = (await call("alice", "POST", `/${org.id}/projects`, { name: "Limit host", key: "LIM" })).body.id;
    for (let i = 0; i < 2; i += 1) assert.equal((await call("alice", "POST", `/${org.id}/projects/${pid}/bugs`, REPORT)).status, 201);
    assert.equal((await call("alice", "POST", `/${org.id}/projects/${pid}/bugs`, REPORT)).status, 429);
    ctx.close();
});
