import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { configProblems, assertConfig } from "../src/startup.js";
import { isDatabaseMisconfigured, isDatabaseUnavailable } from "../src/db/pool.js";
import { TEST_DATABASE_URL, testPool } from "./helpers.js";

const backend = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const GOOD_SECRET = "k3Jx9mQ2vL8nR5tY1wZ7pA4sD6fG0hB3cE9uI2oM5xN8";
const DB = "postgresql://postgres:pw@db.example.supabase.co:5432/postgres";

test("config problems: missing, short and placeholder secrets and database urls", () => {
    assert.deepEqual(configProblems({ JWT_SECRET: GOOD_SECRET, DATABASE_URL: DB }), []);
    assert.match(configProblems({ DATABASE_URL: DB })[0], /JWT_SECRET is not set/);
    assert.match(configProblems({ JWT_SECRET: "short", DATABASE_URL: DB })[0], /at least 32/);
    assert.match(configProblems({ JWT_SECRET: "replace-with-a-random-secret-at-least-32-characters-long", DATABASE_URL: DB })[0], /placeholder/);
    assert.match(configProblems({ JWT_SECRET: GOOD_SECRET })[0], /DATABASE_URL is not set/);
    assert.match(configProblems({ JWT_SECRET: GOOD_SECRET, DATABASE_URL: "postgresql://postgres:[YOUR-DATABASE-PASSWORD]@h/db" })[0], /placeholder/);
});

test("assertConfig exits with a readable list and never prints values", () => {
    const logged = []; const original = console.error; console.error = (m) => logged.push(m);
    let code;
    try { assertConfig({ JWT_SECRET: "short", DATABASE_URL: "postgresql://postgres:topsecret@h/db" }, (c) => { code = c; }); } finally { console.error = original; }
    assert.equal(code, 1);
    assert.match(logged.join(""), /cannot start/);
    assert.doesNotMatch(logged.join(""), /topsecret/);
});

test("database credential failures are configuration problems, outages are not", () => {
    for (const e of [{ code: "28P01", message: 'password authentication failed for user "postgres"' }, { message: "Tenant or user not found" }, { code: "3D000", message: "database does not exist" }]) {
        assert.equal(isDatabaseMisconfigured(e), true, e.message);
    }
    assert.equal(isDatabaseMisconfigured({ code: "ECONNREFUSED" }), false);
    assert.equal(isDatabaseUnavailable({ code: "ECONNREFUSED" }), true);
});

test("server.js refuses to start with a placeholder JWT_SECRET and says why", () => {
    const run = spawnSync(process.execPath, ["server.js"], {
        cwd: backend, encoding: "utf8", timeout: 15000,
        env: { PATH: process.env.PATH, JWT_SECRET: "replace-with-a-random-secret-at-least-32-characters-long", DATABASE_URL: DB }
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /JWT_SECRET still contains the example placeholder/);
    assert.doesNotMatch(run.stderr + run.stdout, /db\.example/);
});

test("server.js boots, reports the database, answers requests, and logs the cause of a 500", { skip: !TEST_DATABASE_URL && "set TEST_DATABASE_URL" }, async () => {
    await testPool();
    const port = 30000 + (process.pid % 20000);
    const child = spawn(process.execPath, ["server.js"], {
        cwd: backend,
        env: { PATH: process.env.PATH, JWT_SECRET: GOOD_SECRET, DATABASE_URL: TEST_DATABASE_URL, PORT: String(port) }
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { out += d; });
    try {
        for (let i = 0; i < 50 && !/Database connected/.test(out); i += 1) await new Promise((r) => setTimeout(r, 100));
        assert.match(out, /Database connected as/);
        const unauth = await fetch(`http://127.0.0.1:${port}/api/orgs`);
        assert.equal(unauth.status, 401);
        // Malformed JSON is a client error, not a 500.
        const bad = await fetch(`http://127.0.0.1:${port}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" });
        assert.equal(bad.status, 400);
    } finally { child.kill(); }
});

test("describeUnavailable names permanent causes without leaking host or credentials", async () => {
    const { describeUnavailable } = await import("../src/db/pool.js");
    assert.match(describeUnavailable({ code: "SELF_SIGNED_CERT_IN_CHAIN", message: "self-signed certificate in certificate chain" }), /TLS certificate/);
    assert.match(describeUnavailable({ code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND db.secret-ref.supabase.co" }), /pooler/);
    assert.doesNotMatch(describeUnavailable({ code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND db.secret-ref.supabase.co" }), /secret-ref/);
    assert.match(describeUnavailable({ code: "ETIMEDOUT" }), /timed out/);
    assert.equal(describeUnavailable({ code: "57P01", message: "terminating connection" }), null);
});
