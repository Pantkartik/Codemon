import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import { TEST_DATABASE_URL, testPool } from "./helpers.js";

const skip = !TEST_DATABASE_URL && "set TEST_DATABASE_URL";

// Simulates one browser profile: a single cookie jar shared by "tabs" that differ only by X-Tab-Id.
async function boot() {
    process.env.JWT_SECRET = "x".repeat(40);
    process.env.REQUIRE_EMAIL_VERIFICATION = "false";
    const { createAuthRouter } = await import("../auth.js");
    const app = express();
    app.use(express.json(), cookieParser());
    app.use("/api/auth", createAuthRouter({ limits: { login: 1000, register: 1000, refresh: 1000, clientFailures: 1000 } }));
    const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const jar = new Map(); // cookie name -> value, like a browser (path-scoped to /api/auth for all of these)
    const call = async (method, path, { body, tab, token } = {}) => {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/auth${path}`, {
            method,
            headers: {
                "content-type": "application/json",
                ...(tab ? { "x-tab-id": tab } : {}),
                ...(token ? { authorization: `Bearer ${token}` } : {}),
                cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ")
            },
            body: body ? JSON.stringify(body) : undefined
        });
        const setCookies = res.headers.getSetCookie?.() ?? [];
        for (const c of setCookies) {
            const [pair] = c.split(";");
            const [name, value] = pair.split("=");
            if (value) jar.set(name, value); else jar.delete(name);
        }
        return { status: res.status, body: await res.json().catch(() => ({})), setCookies };
    };
    return { call, jar, close: () => server.close() };
}

const tag = () => Math.random().toString(36).slice(2, 10);
const creds = (t) => ({ username: `t_${t}`, email: `${t}@test.local`, password: "correct-horse-1" });
const TAB_A = "tabAAAAAAAAAAAAAAAAAAAA";
const TAB_B = "tabBBBBBBBBBBBBBBBBBBBB";

test("two tabs in one browser keep two different users, through logins and refreshes", { skip }, async () => {
    await testPool();
    const { call, close } = await boot();
    try {
        const [ta, tb] = [tag(), tag()];
        const a = await call("POST", "/register", { body: creds(ta), tab: TAB_A });
        const b = await call("POST", "/register", { body: creds(tb), tab: TAB_B });
        assert.equal(a.status, 201);
        assert.equal(b.status, 201);
        assert.ok(a.setCookies.some((c) => c.startsWith(`rt_${TAB_A}=`)), "cookie is named after the tab");

        // The bug: B signing in used to overwrite A's cookie, so A's next refresh became B.
        const refreshA = await call("POST", "/refresh-token", { tab: TAB_A });
        assert.equal(refreshA.status, 200);
        assert.equal(refreshA.body.user.username, `t_${ta}`);
        const refreshB = await call("POST", "/refresh-token", { tab: TAB_B });
        assert.equal(refreshB.body.user.username, `t_${tb}`);
        assert.notEqual(refreshA.body.accessToken, refreshB.body.accessToken);

        // Signing A in as someone else later does not touch B either.
        const tc = tag();
        await call("POST", "/register", { body: creds(tc), tab: TAB_A });
        assert.equal((await call("POST", "/refresh-token", { tab: TAB_A })).body.user.username, `t_${tc}`);
        assert.equal((await call("POST", "/refresh-token", { tab: TAB_B })).body.user.username, `t_${tb}`);
    } finally { close(); }
});

test("a new tab with no session of its own is signed out, even if another tab is signed in", { skip }, async () => {
    await testPool();
    const { call, close } = await boot();
    try {
        await call("POST", "/register", { body: creds(tag()), tab: TAB_A });
        assert.equal((await call("POST", "/refresh-token", { tab: TAB_B })).status, 401);
    } finally { close(); }
});

test("logging out in one tab leaves the other tab signed in", { skip }, async () => {
    await testPool();
    const { call, jar, close } = await boot();
    try {
        await call("POST", "/register", { body: creds(tag()), tab: TAB_A });
        await call("POST", "/register", { body: creds(tag()), tab: TAB_B });
        await call("POST", "/logout", { tab: TAB_A });
        assert.equal(jar.has(`rt_${TAB_A}`), false);
        assert.equal((await call("POST", "/refresh-token", { tab: TAB_A })).status, 401);
        assert.equal((await call("POST", "/refresh-token", { tab: TAB_B })).status, 200);
    } finally { close(); }
});

test("an invalid tab id never becomes a cookie name, and a tab never falls back to another tab's cookie", { skip }, async () => {
    await testPool();
    const { call, close } = await boot();
    try {
        const reg = await call("POST", "/register", { body: creds(tag()), tab: TAB_A });
        for (const bad of ["x", "a b c d e f g h i j k l m", "evil; Path=/", "a".repeat(65)]) {
            const r = await call("POST", "/login", { body: { identifier: "nobody", password: "wrong-password-1" }, tab: bad });
            assert.ok(r.setCookies.every((c) => !c.includes("evil")));
        }
        // Without a valid tab id the request uses the legacy cookie name, which holds nothing here.
        assert.equal((await call("POST", "/refresh-token", { tab: "short" })).status, 401);
        assert.ok(reg.body.accessToken);
    } finally { close(); }
});

test("access tokens identify the caller on their own: each tab's token is its own user whatever cookies exist", { skip }, async () => {
    await testPool();
    const { call, close } = await boot();
    try {
        const [ta, tb] = [tag(), tag()];
        const a = await call("POST", "/register", { body: creds(ta), tab: TAB_A });
        const b = await call("POST", "/register", { body: creds(tb), tab: TAB_B });
        assert.equal((await call("GET", "/get-me", { token: a.body.accessToken })).body.user.username, `t_${ta}`);
        assert.equal((await call("GET", "/get-me", { token: b.body.accessToken })).body.user.username, `t_${tb}`);
    } finally { close(); }
});
