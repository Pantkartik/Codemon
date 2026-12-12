import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import { TEST_DATABASE_URL, testPool } from "./helpers.js";
import { closePool } from "../src/db/pool.js";

const skip = !TEST_DATABASE_URL && "set TEST_DATABASE_URL";

async function boot() {
    process.env.JWT_SECRET = "x".repeat(40);
    const { default: authRouter } = await import("../auth.js");
    const app = express();
    app.use(express.json(), cookieParser());
    app.use("/api/auth", authRouter);
    const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const post = async (path, body) => {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/auth${path}`, {
            method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
        });
        return { status: res.status, body: await res.json() };
    };
    return { post, close: () => server.close() };
}

async function captureErrors(fn) {
    const lines = [];
    const original = console.error;
    console.error = (...args) => lines.push(args.join(" "));
    try { return { result: await fn(), lines }; } finally { console.error = original; }
}

test("register with mail unconfigured reports the mail problem, not a database outage", { skip }, async () => {
    await testPool();
    delete process.env.EMAIL_USER; delete process.env.EMAIL_PASS;
    process.env.REQUIRE_EMAIL_VERIFICATION = "true";
    const { post, close } = await boot();
    const tag = Date.now().toString(36);
    const { result, lines } = await captureErrors(() => post("/register", { username: `m_${tag}`, email: `${tag}@test.local`, password: "correct-horse-1" }));
    close();
    assert.equal(result.status, 503);
    assert.match(result.body.message, /verification email|Email verification/i);
    assert.doesNotMatch(result.body.message, /database/i);
    assert.ok(lines.some((l) => /EMAIL_USER and EMAIL_PASS/.test(l)), "real reason is logged");
});

test("an unreachable database returns 503 and logs code and message without the URL", { skip }, async () => {
    await closePool();
    const secretUrl = "postgresql://postgres:s3cr3t-pass@127.0.0.1:1/postgres";
    process.env.DATABASE_URL = secretUrl;
    process.env.DATABASE_SSL = "disable";
    const { post, close } = await boot();
    const { result, lines } = await captureErrors(() => post("/register", { username: "unreach", email: "u@test.local", password: "correct-horse-1" }));
    close();
    assert.equal(result.status, 503);
    assert.match(result.body.message, /database is unavailable/i);
    const log = lines.join("\n");
    assert.match(log, /ECONNREFUSED/);
    assert.doesNotMatch(log, /s3cr3t-pass/);
    await closePool();
});

test("a misconfigured database gives a generic client message and a detailed log", { skip }, async () => {
    await closePool();
    process.env.DATABASE_URL = "postgresql://postgres:[YOUR-DATABASE-PASSWORD]@db.x.supabase.co:5432/postgres";
    const { post, close } = await boot();
    const { result, lines } = await captureErrors(() => post("/login", { identifier: "a", password: "b" }));
    close();
    assert.equal(result.status, 503);
    assert.doesNotMatch(result.body.message, /YOUR-DATABASE|placeholder/);
    assert.match(lines.join("\n"), /placeholder/);
    await closePool();
});
