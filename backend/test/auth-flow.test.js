import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import { TEST_DATABASE_URL, testPool } from "./helpers.js";
import * as store from "../src/auth/store.js";
import { createHash } from "node:crypto";

const skip = !TEST_DATABASE_URL && "set TEST_DATABASE_URL";

async function boot() {
    process.env.JWT_SECRET = "x".repeat(40);
    delete process.env.EMAIL_USER; delete process.env.EMAIL_PASS; // prove no email is needed
    const { default: authRouter } = await import("../auth.js");
    const app = express();
    app.use(express.json(), cookieParser());
    app.use("/api/auth", authRouter);
    const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const call = async (method, path, body, token) => {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/auth${path}`, {
            method,
            headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
            body: body ? JSON.stringify(body) : undefined
        });
        return { status: res.status, body: await res.json().catch(() => ({})), headers: res.headers };
    };
    return { call, close: () => server.close() };
}

const tag = () => Math.random().toString(36).slice(2, 10);
const creds = (t) => ({ username: `u_${t}`, email: `${t}@test.local`, password: "correct-horse-1" });

test("verification off: register signs the user in immediately, no email needed", { skip }, async () => {
    await testPool();
    process.env.REQUIRE_EMAIL_VERIFICATION = "false";
    const { call, close } = await boot();
    const t = tag();
    const reg = await call("POST", "/register", creds(t));
    assert.equal(reg.status, 201);
    assert.ok(reg.body.accessToken);
    assert.equal(reg.body.requiresOtp, undefined);
    assert.equal(reg.body.user.isVerified, true);
    assert.match(reg.headers.get("set-cookie") ?? "", /refreshToken=/);
    assert.equal((await call("GET", "/get-me", null, reg.body.accessToken)).status, 200);

    const login = await call("POST", "/login", { identifier: `u_${t}`, password: "correct-horse-1" });
    assert.equal(login.status, 200);
    assert.ok(login.body.accessToken);
    assert.equal((await call("POST", "/login", { identifier: `u_${t}`, password: "wrong-password" })).status, 401);
    assert.equal((await call("POST", "/register", creds(t))).status, 409);
    close();
});

test("verification off: an account left unverified by an earlier attempt can sign in and is activated", { skip }, async () => {
    await testPool();
    process.env.REQUIRE_EMAIL_VERIFICATION = "false";
    const { call, close } = await boot();
    const t = tag();
    // Created through the verified path first to obtain a valid scrypt hash, then marked unverified.
    process.env.REQUIRE_EMAIL_VERIFICATION = "false";
    const reg = await call("POST", "/register", creds(t));
    const { getPool } = await import("../src/db/pool.js");
    await getPool().query("update users set is_verified = false where email = $1", [`${t}@test.local`]);
    // An old access token must also keep working while verification is off.
    assert.equal((await call("GET", "/get-me", null, reg.body.accessToken)).status, 200);
    const login = await call("POST", "/login", { identifier: `${t}@test.local`, password: "correct-horse-1" });
    assert.equal(login.status, 200);
    assert.ok(login.body.accessToken);
    const row = await getPool().query("select is_verified from users where email = $1", [`${t}@test.local`]);
    assert.equal(row.rows[0].is_verified, true);
    close();
});

test("verification on: unverified accounts are rejected and the OTP path still issues a session", { skip }, async () => {
    await testPool();
    process.env.REQUIRE_EMAIL_VERIFICATION = "true";
    const { call, close } = await boot();
    const t = tag();
    const user = await store.createUser({ username: `o_${t}`, email: `o${t}@test.local`, passwordHash: "x" });

    // Registration needs mail; without it the error names the mailer and rolls the user back.
    const reg = await call("POST", "/register", creds(tag()));
    assert.equal(reg.status, 503);
    assert.match(reg.body.message, /Email verification|verification email/i);

    // A known OTP is accepted exactly as before, verifies the account, and signs in.
    await store.replaceOtp(user.email, createHash("sha256").update("123456").digest("hex"));
    assert.equal((await call("POST", "/verify-otp", { email: user.email, otp: "000000" })).status, 400);
    const ok = await call("POST", "/verify-otp", { email: user.email, otp: "123456" });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.accessToken);
    assert.equal(ok.body.user.isVerified, true);

    // An unverified user's valid token is refused while verification is required.
    const { getPool } = await import("../src/db/pool.js");
    await getPool().query("update users set is_verified = false where id = $1", [user.id]);
    assert.equal((await call("GET", "/get-me", null, ok.body.accessToken)).status, 401);
    close();
    delete process.env.REQUIRE_EMAIL_VERIFICATION;
});
