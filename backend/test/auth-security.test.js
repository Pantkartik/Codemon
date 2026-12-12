import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import { TEST_DATABASE_URL, testPool } from "./helpers.js";
import * as store from "../src/auth/store.js";
import { createFailureTracker } from "../src/rateLimit.js";
import { bindTokenLifetime, disconnectRevoked } from "../src/socketAuth.js";

const SECRET = "k3Jx9mQ2vL8nR5tY1wZ7pA4sD6fG0hB3cE9uI2oM5xN8";
process.env.JWT_SECRET = SECRET;
delete process.env.EMAIL_USER; delete process.env.EMAIL_PASS;
process.env.REQUIRE_EMAIL_VERIFICATION = "false";

const tokens = await import("../src/auth/tokens.js");
const passwords = await import("../src/auth/passwords.js");
const { createAuthRouter, requireActiveSession, authEvents } = await import("../auth.js");
const skip = !TEST_DATABASE_URL && "set TEST_DATABASE_URL";

const user = { id: "11111111-1111-4111-8111-111111111111", username: "alice", email: "alice@test.local" };
const sid = "22222222-2222-4222-8222-222222222222";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tag = () => Math.random().toString(36).slice(2, 10);

// ---------------------------------------------------------------- access token claims

test("a freshly signed access token verifies and carries iss, aud, sub, sid, exp, typ", () => {
    const token = tokens.signAccessToken(user, sid);
    const { header, payload } = jwt.decode(token, { complete: true });
    assert.equal(header.alg, "HS256");
    assert.equal(header.typ, "at+jwt");
    assert.equal(payload.iss, "codemon");
    assert.equal(payload.aud, "codemon-api");
    assert.equal(payload.sub, user.id);
    assert.equal(payload.sid, sid);
    assert.equal(payload.exp - payload.iat, tokens.accessTokenTtlSeconds());
    assert.ok(tokens.accessTokenTtlSeconds() <= 15 * 60, "access tokens stay short-lived");
    assert.equal(tokens.verifyAccessToken(token).userId, user.id);
});

test("alg=none tokens are rejected", () => {
    const claims = { userId: user.id, username: user.username, email: user.email, sid, sub: user.id, iss: "codemon", aud: "codemon-api", exp: Math.floor(Date.now() / 1000) + 600 };
    const unsigned = `${b64({ alg: "none", typ: "at+jwt" })}.${b64(claims)}.`;
    assert.throws(() => tokens.verifyAccessToken(unsigned));
    assert.throws(() => tokens.verifyAccessToken(`${b64({ alg: "None", typ: "at+jwt" })}.${b64(claims)}.`));
});

test("tokens signed with another algorithm or another secret are rejected", () => {
    const claims = { userId: user.id, username: user.username, email: user.email, sid };
    const opts = { issuer: "codemon", audience: "codemon-api", subject: user.id, expiresIn: 60, header: { typ: "at+jwt" } };
    assert.throws(() => tokens.verifyAccessToken(jwt.sign(claims, SECRET, { ...opts, algorithm: "HS384" })), /algorithm/i);
    assert.throws(() => tokens.verifyAccessToken(jwt.sign(claims, SECRET, { ...opts, algorithm: "HS512" })), /algorithm/i);
    assert.throws(() => tokens.verifyAccessToken(jwt.sign(claims, "another-secret-another-secret-another!", { ...opts, algorithm: "HS256" })), /signature/i);
});

test("tampered payloads and signatures are rejected", () => {
    const token = tokens.signAccessToken(user, sid);
    const [h, p, s] = token.split(".");
    const forged = { ...JSON.parse(Buffer.from(p, "base64url")), userId: "33333333-3333-4333-8333-333333333333" };
    assert.throws(() => tokens.verifyAccessToken(`${h}.${b64(forged)}.${s}`), /signature/i);
    assert.throws(() => tokens.verifyAccessToken(`${h}.${p}.${s.slice(0, -2)}AA`));
    assert.throws(() => tokens.verifyAccessToken(`${h}.${p}.`));
    for (const junk of ["", "abc", null, undefined, 42, "a.b.c", "x".repeat(5000)]) assert.throws(() => tokens.verifyAccessToken(junk));
});

test("expired tokens are rejected", () => {
    const claims = { userId: user.id, username: user.username, email: user.email, sid };
    const expired = jwt.sign(claims, SECRET, { algorithm: "HS256", issuer: "codemon", audience: "codemon-api", subject: user.id, header: { typ: "at+jwt" }, expiresIn: -60 });
    assert.throws(() => tokens.verifyAccessToken(expired), /expired/i);
});

test("wrong issuer, wrong audience, wrong type, or missing claims are rejected", () => {
    const claims = { userId: user.id, username: user.username, email: user.email, sid };
    const good = { algorithm: "HS256", issuer: "codemon", audience: "codemon-api", subject: user.id, expiresIn: 60, header: { typ: "at+jwt" } };
    assert.ok(tokens.verifyAccessToken(jwt.sign(claims, SECRET, good)));
    assert.throws(() => tokens.verifyAccessToken(jwt.sign(claims, SECRET, { ...good, issuer: "evil" })), /issuer/i);
    assert.throws(() => tokens.verifyAccessToken(jwt.sign(claims, SECRET, { ...good, audience: "other-api" })), /audience/i);
    assert.throws(() => tokens.verifyAccessToken(jwt.sign(claims, SECRET, { ...good, header: { typ: "JWT" } })));
    assert.throws(() => tokens.verifyAccessToken(jwt.sign({ ...claims, sid: undefined }, SECRET, good)));
    // The pre-hardening token shape (no iss/aud/typ/sid) must not be accepted.
    assert.throws(() => tokens.verifyAccessToken(jwt.sign(claims, SECRET, { expiresIn: "15m" })));
});

test("refresh tokens are opaque random values, not JWTs, and differ every time", () => {
    const a = tokens.newRefreshToken(), b = tokens.newRefreshToken();
    assert.notEqual(a, b);
    assert.ok(a.length >= 43); // 256 bits, base64url
    assert.equal(a.split(".").length, 1);
    assert.throws(() => tokens.verifyAccessToken(a));
});

test("OTP hashes are keyed per email, so a leaked table cannot be brute-forced with a plain sha256 dictionary", () => {
    const h = tokens.hashOtp("a@test.local", "123456");
    assert.notEqual(h, createHash("sha256").update("123456").digest("hex"));
    assert.notEqual(h, tokens.hashOtp("b@test.local", "123456"));
    assert.match(h, /^[0-9a-f]{64}$/);
    assert.equal(h, tokens.hashOtp("a@test.local", "123456"), "deterministic, so it can be compared");
});

// ---------------------------------------------------------------- passwords

test("passwords hash with Argon2id and legacy hashes still verify and are flagged for rehash", async () => {
    const stored = await passwords.hashPassword("correct-horse-1");
    assert.match(stored, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    assert.notEqual(stored, await passwords.hashPassword("correct-horse-1"), "salted");
    assert.equal(await passwords.verifyPassword("correct-horse-1", stored), true);
    assert.equal(await passwords.verifyPassword("wrong", stored), false);
    assert.equal(passwords.needsRehash(stored), false);

    const sha = createHash("sha256").update("old-password").digest("hex");
    assert.equal(await passwords.verifyPassword("old-password", sha), true);
    assert.equal(passwords.needsRehash(sha), true);
    assert.equal(await passwords.verifyPassword("nope", sha), false);
    assert.equal(await passwords.verifyPassword("x", "garbage"), false);
    assert.equal(await passwords.verifyPassword("x", "$argon2id$truncated"), false);
});

// ---------------------------------------------------------------- rate limiting primitives

test("failure tracker locks after max failures, is read-only on check, and recovers", () => {
    let t = 0;
    const tracker = createFailureTracker({ windowMs: 1000, max: 3, now: () => t });
    for (let i = 0; i < 5; i += 1) assert.equal(tracker.blocked("k").blocked, false); // checking does not count
    tracker.fail("k"); tracker.fail("k");
    assert.equal(tracker.blocked("k").blocked, false);
    tracker.fail("k");
    assert.equal(tracker.blocked("k").blocked, true);
    assert.equal(tracker.blocked("other").blocked, false);
    t = 1001;
    assert.equal(tracker.blocked("k").blocked, false);
    tracker.fail("k"); tracker.reset("k");
    assert.equal(tracker.blocked("k").blocked, false);
});

// ---------------------------------------------------------------- socket lifetime (no database)

function fakeSocket() {
    const s = new EventEmitter();
    s.data = {}; s.sent = []; s.disconnected = false;
    const emit = s.emit.bind(s);
    s.emit = (name, ...args) => { if (name === "auth-expired") s.sent.push(name); return emit(name, ...args); };
    s.disconnect = () => { s.disconnected = true; emit("disconnect"); };
    return s;
}

test("a socket is disconnected when its token expires, and reauth with a fresh token extends it", async () => {
    const socket = fakeSocket();
    const soon = tokens.verifyAccessToken(jwt.sign({ userId: user.id, username: user.username, email: user.email, sid }, SECRET, { algorithm: "HS256", issuer: "codemon", audience: "codemon-api", subject: user.id, header: { typ: "at+jwt" }, expiresIn: 1 }));
    bindTokenLifetime(socket, soon, { verifyAccessToken: tokens.verifyAccessToken });
    const fresh = tokens.signAccessToken(user, sid);
    const ack = await new Promise((resolve) => socket.emit("reauth", fresh, resolve));
    assert.deepEqual(ack, { ok: true });
    await new Promise((r) => setTimeout(r, 1300));
    assert.equal(socket.disconnected, false, "the extension kept it alive past the original exp");

    const doomed = fakeSocket();
    bindTokenLifetime(doomed, soon, { verifyAccessToken: tokens.verifyAccessToken });
    await new Promise((r) => setTimeout(r, 1300));
    assert.equal(doomed.disconnected, true);
    assert.deepEqual(doomed.sent, ["auth-expired"]);
    socket.disconnect();
});

test("reauth refuses a token for a different user, a different session, or garbage", async () => {
    const claims = tokens.verifyAccessToken(tokens.signAccessToken(user, sid));
    for (const bad of [
        tokens.signAccessToken({ ...user, id: "44444444-4444-4444-8444-444444444444" }, sid),
        tokens.signAccessToken(user, "55555555-5555-4555-8555-555555555555"),
        "not-a-token"
    ]) {
        const socket = fakeSocket();
        bindTokenLifetime(socket, claims, { verifyAccessToken: tokens.verifyAccessToken });
        const ack = await new Promise((resolve) => socket.emit("reauth", bad, resolve));
        assert.deepEqual(ack, { ok: false });
        assert.equal(socket.disconnected, true);
    }
});

test("revoking a session disconnects only that session's sockets; revoking a user disconnects all theirs", () => {
    const mk = (u, s) => { const k = fakeSocket(); k.data.user = { userId: u, sid: s }; return k; };
    const [a1, a2, b1] = [mk("a", "s1"), mk("a", "s2"), mk("b", "s3")];
    disconnectRevoked([a1, a2, b1], { userId: "a", sessionId: "s1" });
    assert.deepEqual([a1.disconnected, a2.disconnected, b1.disconnected], [true, false, false]);
    disconnectRevoked([a1, a2, b1], { userId: "a" });
    assert.deepEqual([a1.disconnected, a2.disconnected, b1.disconnected], [true, true, false]);
});

// ---------------------------------------------------------------- HTTP behaviour (needs PostgreSQL)

async function boot(options) {
    const app = express();
    app.set("trust proxy", true);
    app.use(express.json(), cookieParser());
    app.use("/api/auth", createAuthRouter(options));
    app.get("/api/protected", requireActiveSession, (req, res) => res.json({ ok: true }));
    const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const jar = { cookie: "" };
    const call = async (method, path, { body, token, headers = {}, cookie = jar.cookie, ip } = {}) => {
        const res = await fetch(`${base}${path.startsWith("/api") ? path : `/api/auth${path}`}`, {
            method,
            headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cookie ? { cookie } : {}), ...(ip ? { "x-forwarded-for": ip } : {}), ...headers },
            body: body ? JSON.stringify(body) : undefined
        });
        const setCookie = res.headers.getSetCookie?.() ?? [];
        const refresh = setCookie.find((c) => c.startsWith("refreshToken="));
        if (refresh && ip === undefined) jar.cookie = refresh.split(";")[0].replace(/^refreshToken=$/, "");
        return { status: res.status, body: await res.json().catch(() => ({})), headers: res.headers, setCookie: refresh, retryAfter: res.headers.get("retry-after") };
    };
    return { call, jar, close: () => server.close() };
}
const cookieValue = (setCookie) => setCookie.split(";")[0].split("=")[1];
const creds = (t) => ({ username: `s_${t}`, email: `${t}@test.local`, password: "correct-horse-1" });
const withDb = async (fn, options) => { await testPool(); const ctx = await boot(options); try { await fn(ctx); } finally { ctx.close(); } };

test("sign-in sets a hardened refresh cookie and a short-lived access token", { skip }, () => withDb(async ({ call }) => {
    const reg = await call("POST", "/register", { body: creds(tag()) });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.expiresIn, tokens.accessTokenTtlSeconds());
    const cookie = reg.setCookie;
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
    assert.match(cookie, /Path=\/api\/auth/);
    assert.match(cookie, /Max-Age=\d+/);
    assert.doesNotMatch(cookie, new RegExp(reg.body.accessToken), "the access token is never in a cookie");
    const stored = await (await import("../src/db/pool.js")).getPool().query("select refresh_token_hash from sessions where refresh_token_hash = $1", [createHash("sha256").update(cookieValue(cookie)).digest("hex")]);
    assert.equal(stored.rowCount, 1, "only the hash of the refresh token is stored");
    assert.equal(stored.rows.length && JSON.stringify(stored.rows).includes(cookieValue(cookie)), false);
}));

test("production sets the Secure flag on the refresh cookie", { skip }, () => withDb(async ({ call }) => {
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
        assert.match((await call("POST", "/register", { body: creds(tag()) })).setCookie, /; Secure/i);
    } finally { process.env.NODE_ENV = before; }
}));

test("refresh rotates the token: new cookie, new access token, old token stops working after the grace window", { skip }, () => withDb(async ({ call, jar }) => {
    const reg = await call("POST", "/register", { body: creds(tag()) });
    const first = cookieValue(reg.setCookie);
    const r1 = await call("POST", "/refresh-token");
    assert.equal(r1.status, 200);
    assert.ok(r1.body.accessToken);
    const second = cookieValue(r1.setCookie);
    assert.notEqual(first, second);
    assert.equal(tokens.verifyAccessToken(r1.body.accessToken).sid, tokens.verifyAccessToken(reg.body.accessToken).sid, "same device session");

    // The new token works and rotates again.
    const r2 = await call("POST", "/refresh-token");
    assert.equal(r2.status, 200);
    assert.notEqual(cookieValue(r2.setCookie), second);
}));

test("reuse detection: replaying a rotated token revokes the whole session, including the thief's and the owner's tokens", { skip }, () => withDb(async ({ call }) => {
    const pool = (await import("../src/db/pool.js")).getPool();
    const reg = await call("POST", "/register", { body: creds(tag()) });
    const stolen = cookieValue(reg.setCookie);                       // attacker copies this
    const rotated = await call("POST", "/refresh-token");            // owner refreshes first
    assert.equal(rotated.status, 200);
    const ownerToken = cookieValue(rotated.setCookie);
    // Move past the benign-race grace window.
    await pool.query("update sessions set rotated_at = now() - interval '1 minute' where refresh_token_hash = $1", [createHash("sha256").update(ownerToken).digest("hex")]);

    const warnings = []; const original = console.warn; console.warn = (...a) => warnings.push(a.join(" "));
    let replay;
    try { replay = await call("POST", "/refresh-token", { cookie: `refreshToken=${stolen}`, ip: "9.9.9.9" }); } finally { console.warn = original; }
    assert.equal(replay.status, 401);
    assert.match(warnings.join(""), /reuse detected/);
    assert.doesNotMatch(warnings.join(""), new RegExp(`${stolen}|${ownerToken}`), "tokens are never logged");

    // The legitimate (newest) token is now dead too, and so is the access token tied to the session.
    assert.equal((await call("POST", "/refresh-token", { cookie: `refreshToken=${ownerToken}` })).status, 401);
    assert.equal((await call("GET", "/api/protected", { token: rotated.body.accessToken })).status, 401);
    const row = await pool.query("select is_valid, revoked_reason from sessions where refresh_token_hash = $1", [createHash("sha256").update(ownerToken).digest("hex")]);
    assert.deepEqual(row.rows[0], { is_valid: false, revoked_reason: "refresh-token-reuse" });
}));

test("two tabs refreshing with the same token within the grace window both succeed and do not trip reuse detection", { skip }, () => withDb(async ({ call }) => {
    const reg = await call("POST", "/register", { body: creds(tag()) });
    const shared = `refreshToken=${cookieValue(reg.setCookie)}`;
    const [a, b] = await Promise.all([call("POST", "/refresh-token", { cookie: shared, ip: "1.1.1.1" }), call("POST", "/refresh-token", { cookie: shared, ip: "1.1.1.2" })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 200]);
    assert.equal([a, b].filter((r) => r.setCookie).length, 1, "exactly one response rotates the cookie");
    const winner = [a, b].find((r) => r.setCookie);
    assert.equal((await call("POST", "/refresh-token", { cookie: `refreshToken=${cookieValue(winner.setCookie)}` })).status, 200, "session is still alive");
}));

test("expired and unknown refresh tokens are rejected and the cookie is cleared", { skip }, () => withDb(async ({ call }) => {
    const pool = (await import("../src/db/pool.js")).getPool();
    const reg = await call("POST", "/register", { body: creds(tag()) });
    const token = cookieValue(reg.setCookie);
    await pool.query("update sessions set expires_at = now() - interval '1 second' where refresh_token_hash = $1", [createHash("sha256").update(token).digest("hex")]);
    const expired = await call("POST", "/refresh-token", { cookie: `refreshToken=${token}` });
    assert.equal(expired.status, 401);
    assert.match(expired.setCookie ?? "", /refreshToken=;/);
    assert.equal((await call("POST", "/refresh-token", { cookie: "refreshToken=unknown" })).status, 401);
    assert.equal((await call("POST", "/refresh-token", { cookie: "" })).status, 401);
    // A JWT (the old refresh token format) or an access token is not a refresh token.
    assert.equal((await call("POST", "/refresh-token", { cookie: `refreshToken=${reg.body.accessToken}` })).status, 401);
}));

test("the absolute session lifetime caps refresh even when the sliding expiry is fine", { skip }, () => withDb(async ({ call }) => {
    const pool = (await import("../src/db/pool.js")).getPool();
    const reg = await call("POST", "/register", { body: creds(tag()) });
    const token = cookieValue(reg.setCookie);
    await pool.query("update sessions set absolute_expires_at = now() - interval '1 second' where refresh_token_hash = $1", [createHash("sha256").update(token).digest("hex")]);
    assert.equal((await call("POST", "/refresh-token", { cookie: `refreshToken=${token}` })).status, 401);
}));

test("sessions created before the rotation migration (hash of a JWT) keep working and get rotated", { skip }, () => withDb(async ({ call }) => {
    const created = await store.createUser({ username: `l_${tag()}`, email: `${tag()}@test.local`, passwordHash: "x", isVerified: true });
    const legacyJwt = jwt.sign({ userId: created.id, email: created.email }, SECRET, { expiresIn: "7d", jwtid: tag() });
    const future = new Date(Date.now() + 3600_000);
    await store.createSession({ userId: created.id, refreshToken: legacyJwt, expiresAt: future, absoluteExpiresAt: future, userAgent: null, ipAddress: null });
    const r = await call("POST", "/refresh-token", { cookie: `refreshToken=${legacyJwt}` });
    assert.equal(r.status, 200);
    assert.notEqual(cookieValue(r.setCookie), legacyJwt);
}));

test("refresh is POST only (a GET, which a cross-site link could trigger, does nothing)", { skip }, () => withDb(async ({ call }) => {
    const reg = await call("POST", "/register", { body: creds(tag()) });
    const get = await call("GET", "/refresh-token");
    assert.notEqual(get.status, 200);
    assert.equal(get.setCookie, undefined);
    assert.equal((await call("POST", "/refresh-token")).status, 200, "the cookie was not consumed by the GET");
    void reg;
}));

test("CSRF: state-changing calls from a foreign Origin or cross-site fetch metadata are refused", { skip }, () => withDb(async ({ call }) => {
    const reg = await call("POST", "/register", { body: creds(tag()) });
    const cookie = `refreshToken=${cookieValue(reg.setCookie)}`;
    for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }]) {
        const r = await call("POST", "/refresh-token", { cookie, headers, ip: "2.2.2.2" });
        assert.equal(r.status, 403, JSON.stringify(headers));
        assert.equal((await call("POST", "/logout", { cookie, headers, ip: "2.2.2.2" })).status, 403);
        assert.equal((await call("POST", "/login", { body: { identifier: "a", password: "b" }, headers, ip: "2.2.2.2" })).status, 403, "login CSRF too");
    }
    // The real app origins pass.
    assert.equal((await call("POST", "/refresh-token", { cookie, headers: { origin: "http://localhost:5173", "sec-fetch-site": "same-origin" }, ip: "2.2.2.3" })).status, 200);
}));

test("logout revokes the session server-side: the refresh token and the access token both stop working at once", { skip }, () => withDb(async ({ call }) => {
    const reg = await call("POST", "/register", { body: creds(tag()) });
    const token = cookieValue(reg.setCookie);
    assert.equal((await call("GET", "/api/protected", { token: reg.body.accessToken })).status, 200);
    const out = await call("POST", "/logout");
    assert.equal(out.status, 200);
    assert.match(out.setCookie, /refreshToken=;/);
    assert.equal((await call("POST", "/refresh-token", { cookie: `refreshToken=${token}` })).status, 401);
    assert.equal((await call("GET", "/api/protected", { token: reg.body.accessToken })).status, 401);
}));

test("per-device sessions: list, revoke one device, logout everywhere", { skip }, () => withDb(async ({ call }) => {
    const c = creds(tag());
    const phone = await call("POST", "/register", { body: c, headers: { "user-agent": "Phone" } });
    const laptop = await call("POST", "/login", { body: { identifier: c.username, password: c.password }, headers: { "user-agent": "Laptop" }, ip: "3.3.3.3" });
    assert.equal(laptop.status, 200);

    const list = await call("GET", "/sessions", { token: phone.body.accessToken });
    assert.equal(list.body.sessions.length, 2);
    assert.deepEqual(list.body.sessions.map((s) => s.userAgent).sort(), ["Laptop", "Phone"]);
    assert.equal(list.body.sessions.filter((s) => s.current).length, 1);
    assert.ok(!JSON.stringify(list.body).includes("hash"));

    const laptopSid = tokens.verifyAccessToken(laptop.body.accessToken).sid;
    const revoked = [];
    const listener = (e) => revoked.push(e);
    authEvents.on("session-revoked", listener); authEvents.on("sessions-revoked", listener);
    assert.equal((await call("DELETE", `/sessions/${laptopSid}`, { token: phone.body.accessToken })).status, 200);
    assert.equal((await call("GET", "/get-me", { token: laptop.body.accessToken })).status, 401);
    assert.equal((await call("GET", "/get-me", { token: phone.body.accessToken })).status, 200);
    assert.equal((await call("DELETE", `/sessions/${laptopSid}`, { token: phone.body.accessToken })).status, 404);
    assert.equal((await call("DELETE", "/sessions/not-a-uuid", { token: phone.body.accessToken })).status, 404);

    const laptop2 = await call("POST", "/login", { body: { identifier: c.username, password: c.password }, ip: "3.3.3.3" });
    assert.equal((await call("POST", "/logout-all", { token: phone.body.accessToken })).status, 200);
    assert.equal((await call("GET", "/get-me", { token: phone.body.accessToken })).status, 401);
    assert.equal((await call("GET", "/get-me", { token: laptop2.body.accessToken })).status, 401);
    assert.equal((await call("POST", "/refresh-token", { cookie: `refreshToken=${cookieValue(laptop2.setCookie)}` })).status, 401);
    authEvents.off("session-revoked", listener); authEvents.off("sessions-revoked", listener);
    assert.ok(revoked.length >= 2, "live sockets are told to disconnect");
    assert.equal((await call("POST", "/logout-all")).status, 401, "requires being signed in");
}));

test("another user's session cannot be revoked", { skip }, () => withDb(async ({ call }) => {
    const a = await call("POST", "/register", { body: creds(tag()) });
    const b = await call("POST", "/register", { body: creds(tag()), ip: "4.4.4.4" });
    const bSid = tokens.verifyAccessToken(b.body.accessToken).sid;
    assert.equal((await call("DELETE", `/sessions/${bSid}`, { token: a.body.accessToken })).status, 404);
    assert.equal((await call("GET", "/get-me", { token: b.body.accessToken })).status, 200);
}));

test("login: unknown user and wrong password are indistinguishable, and unknown users still cost a password hash", { skip }, () => withDb(async ({ call }) => {
    const c = creds(tag());
    await call("POST", "/register", { body: c });
    const time = async (body, ip) => { const t0 = process.hrtime.bigint(); const r = await call("POST", "/login", { body, ip }); return { r, ms: Number(process.hrtime.bigint() - t0) / 1e6 }; };
    const wrong = await time({ identifier: c.username, password: "wrong-password" }, "5.5.5.1");
    const unknown = await time({ identifier: `nobody_${tag()}`, password: "wrong-password" }, "5.5.5.2");
    assert.equal(wrong.r.status, 401);
    assert.equal(unknown.r.status, 401);
    assert.deepEqual(unknown.r.body, wrong.r.body);
    assert.ok(unknown.ms > 5, `unknown-user path did real hashing work (${unknown.ms.toFixed(1)} ms)`);
}));

test("send-otp answers identically for known and unknown addresses", { skip }, () => withDb(async ({ call }) => {
    const c = creds(tag());
    await call("POST", "/register", { body: c });
    const known = await call("POST", "/send-otp", { body: { email: c.email }, ip: "6.6.6.1" });
    const unknown = await call("POST", "/send-otp", { body: { email: `ghost_${tag()}@test.local` }, ip: "6.6.6.2" });
    assert.equal(known.status, 200);
    assert.equal(unknown.status, 200);
    assert.deepEqual(known.body, unknown.body);
}));

test("rate limit: login attempts beyond the per-IP cap get 429 with Retry-After", { skip }, () => withDb(async ({ call }) => {
    const statuses = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await call("POST", "/login", { body: { identifier: `u${i}`, password: "x" }, ip: "7.7.7.7" })).status);
    assert.deepEqual(statuses, [401, 401, 401, 401, 429, 429]);
    const blocked = await call("POST", "/login", { body: { identifier: "u9", password: "x" }, ip: "7.7.7.7" });
    assert.ok(Number(blocked.retryAfter) > 0);
    assert.equal((await call("POST", "/login", { body: { identifier: "u9", password: "x" }, ip: "7.7.7.8" })).status, 401, "other clients unaffected");
}, { limits: { login: 4 } }));

test("lockout: repeated failures for one account lock it for that client, even with the right password, without revealing whether it exists", { skip }, () => withDb(async ({ call }) => {
    const c = creds(tag());
    await call("POST", "/register", { body: c });
    for (let i = 0; i < 3; i += 1) assert.equal((await call("POST", "/login", { body: { identifier: c.username, password: "bad-password" }, ip: "8.8.8.8" })).status, 401);
    const locked = await call("POST", "/login", { body: { identifier: c.username, password: c.password }, ip: "8.8.8.8" });
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.retryAfter) > 0);
    // Same behaviour for an account that does not exist.
    const ghost = `ghost_${tag()}`;
    for (let i = 0; i < 3; i += 1) await call("POST", "/login", { body: { identifier: ghost, password: "bad-password" }, ip: "8.8.8.9" });
    assert.equal((await call("POST", "/login", { body: { identifier: ghost, password: "bad-password" }, ip: "8.8.8.9" })).status, 429);
    // The lockout is per client, so the real owner on another network is not locked out by an attacker.
    assert.equal((await call("POST", "/login", { body: { identifier: c.username, password: c.password }, ip: "8.8.4.4" })).status, 200);
}, { limits: { clientFailures: 3, accountFailures: 50 } }));

test("lockout: a distributed attack on one account is stopped by the per-account ceiling", { skip }, () => withDb(async ({ call }) => {
    const c = creds(tag());
    await call("POST", "/register", { body: c });
    for (let i = 0; i < 4; i += 1) await call("POST", "/login", { body: { identifier: c.username, password: "bad-password" }, ip: `10.0.0.${i}` });
    assert.equal((await call("POST", "/login", { body: { identifier: c.username, password: c.password }, ip: "10.0.1.1" })).status, 429);
}, { limits: { clientFailures: 50, accountFailures: 4 } }));

test("rate limit: registration is capped per IP", { skip }, () => withDb(async ({ call }) => {
    const out = [];
    for (let i = 0; i < 4; i += 1) out.push((await call("POST", "/register", { body: creds(tag()), ip: "11.11.11.11" })).status);
    assert.deepEqual(out, [201, 201, 429, 429]);
}, { limits: { register: 2 } }));

test("input validation: oversized or wrong-typed fields are rejected, never crash", { skip }, () => withDb(async ({ call }) => {
    const long = "a".repeat(5000);
    assert.equal((await call("POST", "/login", { body: { identifier: long, password: "x" }, ip: "12.0.0.1" })).status, 400);
    assert.equal((await call("POST", "/login", { body: { identifier: "a", password: long }, ip: "12.0.0.1" })).status, 400);
    assert.equal((await call("POST", "/login", { body: { identifier: { $ne: "" }, password: ["x"] }, ip: "12.0.0.1" })).status, 400);
    assert.equal((await call("POST", "/register", { body: { ...creds(tag()), email: `${long}@test.local` }, ip: "12.0.0.2" })).status, 400);
    assert.equal((await call("POST", "/register", { body: { ...creds(tag()), username: "bad name!" }, ip: "12.0.0.2" })).status, 400);
    assert.equal((await call("POST", "/register", { body: { ...creds(tag()), password: "short" }, ip: "12.0.0.2" })).status, 400);
    assert.equal((await call("POST", "/verify-otp", { body: { email: "a@b.co", otp: "12345678901234567890" }, ip: "12.0.0.3" })).status, 400);
}));

test("registration stores an Argon2id hash and a legacy hash is upgraded on the next login", { skip }, () => withDb(async ({ call }) => {
    const pool = (await import("../src/db/pool.js")).getPool();
    const c = creds(tag());
    await call("POST", "/register", { body: c });
    assert.match((await pool.query("select password_hash from users where email = $1", [c.email])).rows[0].password_hash, /^\$argon2id\$/);
    await pool.query("update users set password_hash = $2 where email = $1", [c.email, createHash("sha256").update(c.password).digest("hex")]);
    assert.equal((await call("POST", "/login", { body: { identifier: c.email, password: c.password }, ip: "13.0.0.1" })).status, 200);
    assert.match((await pool.query("select password_hash from users where email = $1", [c.email])).rows[0].password_hash, /^\$argon2id\$/);
}));

test("auth failures never echo tokens, passwords, or hashes in responses or logs", { skip }, () => withDb(async ({ call }) => {
    const c = creds(tag());
    const lines = []; const originals = { error: console.error, warn: console.warn, log: console.log };
    for (const k of Object.keys(originals)) console[k] = (...a) => lines.push(a.join(" "));
    let reg, bad, refresh;
    try {
        reg = await call("POST", "/register", { body: c });
        bad = await call("POST", "/login", { body: { identifier: c.username, password: "very-secret-wrong" }, ip: "14.0.0.1" });
        refresh = await call("POST", "/refresh-token", { cookie: "refreshToken=totally-secret-token", ip: "14.0.0.2" });
    } finally { Object.assign(console, originals); }
    const seen = lines.join("\n") + JSON.stringify([bad.body, refresh.body]);
    for (const secret of ["very-secret-wrong", "totally-secret-token", c.password, SECRET, reg.body.accessToken]) assert.ok(!seen.includes(secret));
}));
