import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createOrgRouter } from "../src/orgs/router.js";
import { setup } from "./helpers.js";

async function boot(limits) {
    const ctx = setup();
    const app = express();
    app.use(express.json());
    const requireAuth = (req, res, next) => {
        const name = req.get("x-test-user");
        if (!name) return res.status(401).json({ message: "Sign in to continue." });
        req.authUser = { userId: `u-${name}`, username: name };
        next();
    };
    app.use("/api/orgs", createOrgRouter({ service: ctx.service, requireAuth, limits, isValidId: (v) => /^[\w-]+$/.test(v) }));
    const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const base = `http://127.0.0.1:${server.address().port}/api/orgs`;
    const call = async (as, method, path, body) => {
        const res = await fetch(base + path, {
            method,
            headers: { "content-type": "application/json", ...(as ? { "x-test-user": as } : {}) },
            body: body ? JSON.stringify(body) : undefined
        });
        return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
    };
    return { call, close: () => server.close() };
}

test("requires authentication", async () => {
    const { call, close } = await boot();
    assert.equal((await call(null, "GET", "/")).status, 401);
    close();
});

test("full flow over HTTP: create, invite, join, promote, remove, delete", async () => {
    const { call, close } = await boot();
    const org = (await call("alice", "POST", "/", { name: "Compilers Club" })).body;
    const invite = (await call("alice", "POST", `/${org.id}/invites`, { maxUses: 2 })).body;
    assert.match(invite.url, /\/join\//);

    assert.equal((await call("bob", "POST", "/join/invite", { token: invite.token })).status, 200);
    assert.equal((await call("bob", "GET", `/${org.id}`)).body.role, "member");
    assert.equal((await call("bob", "GET", `/${org.id}/invites`)).status, 403);

    assert.equal((await call("alice", "PATCH", `/${org.id}/members/u-bob`, { role: "admin" })).status, 200);
    assert.equal((await call("bob", "GET", `/${org.id}/invites`)).status, 200);
    assert.equal((await call("bob", "DELETE", `/${org.id}`)).status, 403);

    assert.equal((await call("alice", "DELETE", `/${org.id}/members/u-bob`)).status, 200);
    assert.equal((await call("bob", "GET", `/${org.id}`)).status, 404);
    assert.equal((await call("alice", "DELETE", `/${org.id}`)).status, 200);
    close();
});

test("joining is rate limited", async () => {
    const { call, close } = await boot({ join: 3 });
    for (let i = 0; i < 3; i += 1) assert.equal((await call("mallory", "POST", "/join/code", { code: "AAAAA-AAAAA" })).status, 404);
    const blocked = await call("mallory", "POST", "/join/code", { code: "AAAAA-AAAAA" });
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get("retry-after"));
    close();
});

test("malformed ids return 404, not 500", async () => {
    const { call, close } = await boot();
    assert.equal((await call("alice", "GET", "/not%20an%20id!")).status, 404);
    close();
});
