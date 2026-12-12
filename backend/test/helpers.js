import { createMemoryRepository } from "../src/orgs/repository.memory.js";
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
