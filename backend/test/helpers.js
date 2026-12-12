import test from "node:test";
import { randomUUID } from "node:crypto";
import { createMemoryRepository } from "../src/orgs/repository.memory.js";
import { createPgRepository } from "../src/orgs/repository.pg.js";
import { runMigrations } from "../src/db/migrate.js";
import * as store from "../src/auth/store.js";
import { createOrgService } from "../src/orgs/service.js";

export const user = (name) => ({ userId: `u-${name}`, username: name });

export function setup(options = {}) {
    const repo = createMemoryRepository();
    const clock = { t: new Date("2026-01-01T00:00:00Z") };
    const users = new Map();
    const service = createOrgService({
        repo,
        findUserByUsername: async (name) => users.get(name) ?? null,
        now: () => clock.t,
        ...options
    });
    const register = (name) => { const u = user(name); users.set(name, u); return u; };
    return { repo, service, clock, register };
}

export async function rejects(promise, status) {
    try {
        await promise;
    } catch (error) {
        if (error.status !== status) throw new Error(`expected ${status}, got ${error.status} (${error.message})`);
        return error;
    }
    throw new Error(`expected rejection with ${status}`);
}

// ---- PostgreSQL backend -------------------------------------------------
// Set TEST_DATABASE_URL to a disposable database, for example
//   postgresql://postgres@127.0.0.1:5432/codemon_test
// The same service tests then run against the real SQL repository.
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

let migrated;
export async function testPool() {
    process.env.DATABASE_URL = TEST_DATABASE_URL; // the auth store reads the shared pool
    const { getPool } = await import("../src/db/pool.js");
    const pool = getPool();
    migrated ??= runMigrations(pool);
    await migrated;
    return pool;
}

export async function setupPg(options = {}) {
    const pool = await testPool();
    const repo = createPgRepository(pool);
    const clock = { t: new Date("2026-01-01T00:00:00Z") };
    const service = (await import("../src/orgs/service.js")).createOrgService({
        repo,
        findUserByUsername: async (name) => {
            const u = await store.findActiveUserByUsername(name, true);
            return u && { userId: u.id, username: u.username };
        },
        now: () => clock.t,
        ...options
    });
    // Real users are required by foreign keys; usernames are unique per run.
    const register = async (name) => {
        const created = await store.createUser({
            username: `${name}-${randomUUID().slice(0, 8)}`.slice(0, 24),
            email: `${randomUUID()}@test.local`, passwordHash: "x"
        });
        await store.markVerified(created.id);
        return { userId: created.id, username: created.username };
    };
    return { repo, service, clock, register, pool };
}

/** Registers one test per available backend: memory always, postgres when configured. */
export function backendTest(name, fn) {
    test(`[memory] ${name}`, () => fn(async (options) => setup(options)));
    test(`[postgres] ${name}`, { skip: !TEST_DATABASE_URL && "set TEST_DATABASE_URL" }, () => fn((options) => setupPg(options)));
}
