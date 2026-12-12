import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as Y from "yjs";
import { TEST_DATABASE_URL, testPool, setupPg } from "./helpers.js";
import { runMigrations } from "../src/db/migrate.js";
import { createYjsPostgresPersistence } from "../src/db/yjsPersistence.js";
import * as store from "../src/auth/store.js";

const skip = !TEST_DATABASE_URL && "set TEST_DATABASE_URL";

test("migrations are idempotent and tracked", { skip }, async () => {
    const pool = await testPool();
    assert.deepEqual(await runMigrations(pool), []);
    const { rows } = await pool.query("select name from schema_migrations order by name");
    assert.equal(rows[0].name, "001_init.sql");
});

test("migrations run concurrently without double-applying", { skip }, async () => {
    const pool = await testPool();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mig-"));
    const table = `t_${Date.now()}`;
    fs.writeFileSync(path.join(dir, "001_x.sql"), `create table ${table} (id int);`);
    const results = await Promise.all([runMigrations(pool, dir), runMigrations(pool, dir), runMigrations(pool, dir)]);
    assert.equal(results.flat().length, 1);
    await pool.query(`drop table ${table}; delete from schema_migrations where name = '001_x.sql'`);
});

test("schema: one owner per org, role check, counter floor", { skip }, async () => {
    const { pool, register, service } = await setupPg();
    const owner = await register("o"), other = await register("x");
    const org = await service.createOrg(owner, "Constraint Lab");
    await assert.rejects(pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'owner')", [org.id, other.userId]));
    await assert.rejects(pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'god')", [org.id, other.userId]));
    await assert.rejects(pool.query("update organizations set member_count = -1 where id = $1", [org.id]));
});

test("schema: RLS is enabled on every application table", { skip }, async () => {
    const pool = await testPool();
    const { rows } = await pool.query(
        `select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity and relname <> 'schema_migrations'`);
    assert.deepEqual(rows, []);
});

test("concurrent joins at the limit never overshoot (200 racers, limit 10)", { skip }, async () => {
    const ctx = await setupPg({ memberLimit: 10 });
    const owner = await ctx.register("o");
    const org = await ctx.service.createOrg(owner, "Race Lab");
    const { code } = await ctx.service.getOrg(owner, org.id);
    const people = await Promise.all(Array.from({ length: 200 }, (_, i) => ctx.register(`r${i}`)));
    const results = await Promise.allSettled(people.map((p) => ctx.service.joinByCode(p, code)));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 9);
    const { rows } = await ctx.pool.query(
        "select o.member_count, (select count(*)::int from memberships where org_id = o.id) as actual from organizations o where id = $1", [org.id]);
    assert.deepEqual(rows[0], { member_count: 10, actual: 10 });
});

test("deleting an org cascades to memberships and invites", { skip }, async () => {
    const ctx = await setupPg();
    const owner = await ctx.register("o");
    const org = await ctx.service.createOrg(owner, "Cascade Lab");
    await ctx.service.createInvite(owner, org.id);
    await ctx.service.deleteOrg(owner, org.id);
    for (const table of ["memberships", "invites"]) {
        const { rows } = await ctx.pool.query(`select count(*)::int n from ${table} where org_id = $1`, [org.id]);
        assert.equal(rows[0].n, 0, table);
    }
});

test("auth store: unique constraints, hashed refresh tokens, otp lifecycle", { skip }, async () => {
    await testPool();
    const tag = Date.now().toString(36);
    const user = await store.createUser({ username: `u_${tag}`, email: `${tag}@test.local`, passwordHash: "h" });
    await assert.rejects(store.createUser({ username: `u_${tag}`, email: `other${tag}@test.local`, passwordHash: "h" }), { code: "23505" });
    await assert.rejects(store.createUser({ username: `v_${tag}`, email: `${tag}@test.local`, passwordHash: "h" }), { code: "23505" });

    const rawToken = `raw-${tag}`;
    const future = new Date(Date.now() + 60_000);
    const sessionId = await store.createSession({ userId: user.id, refreshToken: rawToken, expiresAt: future, absoluteExpiresAt: future, userAgent: null, ipAddress: null });
    const { getPool } = await import("../src/db/pool.js");
    const stored = await getPool().query("select refresh_token_hash from sessions where user_id = $1", [user.id]);
    assert.notEqual(stored.rows[0].refresh_token_hash, rawToken);
    assert.equal((await store.findSessionByRefreshToken(rawToken)).id, sessionId);
    assert.ok(await store.isSessionActive(sessionId));
    await store.revokeSessionByRefreshToken(rawToken);
    assert.equal(await store.isSessionActive(sessionId), false);

    await store.replaceOtp(user.email, "otp-hash");
    const otp = await store.latestOtp(user.email);
    await store.bumpOtpAttempts(otp.id);
    assert.equal((await store.latestOtp(user.email)).attempts, 1);
    await store.deleteUser(user.id);
});

test("yjs persistence: document survives a restart", { skip }, async () => {
    const pool = await testPool();
    const name = `y-org:test-${Date.now()}`;
    const first = createYjsPostgresPersistence(pool, { debounceMs: 20 });
    const docA = new Y.Doc();
    await first.bindState(name, docA);
    docA.getMap("files").set("main.js", new Y.Text("console.log('hi')"));
    await new Promise((r) => setTimeout(r, 100)); // debounced save fires while connected

    const second = createYjsPostgresPersistence(pool, { debounceMs: 20 });
    const docB = new Y.Doc();
    await second.bindState(name, docB);
    assert.equal(docB.getMap("files").get("main.js").toString(), "console.log('hi')");

    docB.getMap("files").get("main.js").insert(0, "// ");
    await second.writeState(name, docB); // final write on last disconnect
    const docC = new Y.Doc();
    await createYjsPostgresPersistence(pool).bindState(name, docC);
    assert.equal(docC.getMap("files").get("main.js").toString(), "// console.log('hi')");
    first.dispose(); second.dispose();
    await pool.query("delete from yjs_documents where name = $1", [name]);
});
