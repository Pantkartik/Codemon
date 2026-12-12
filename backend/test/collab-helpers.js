import test from "node:test";
import { createMemoryCollabRepository } from "../src/collab/repository.memory.js";
import { createPgCollabRepository } from "../src/collab/repository.pg.js";
import { createCollabService } from "../src/collab/service.js";
import { setup, setupPg, TEST_DATABASE_URL } from "./helpers.js";

/**
 * Wraps an organization test context (memory or PostgreSQL) with a collab service
 * on the matching repository, plus helpers to build organizations quickly.
 */
export async function collabContext(base, options = {}) {
    const repo = base.pool ? createPgCollabRepository(base.pool) : createMemoryCollabRepository();
    const collab = createCollabService({
        repo,
        getOrgMembership: (orgId, userId) => base.repo.getMembership(orgId, userId),
        listOrgMembers: (orgId) => base.repo.listMembers(orgId),
        orgEvents: base.service.events,
        now: () => base.clock.t,
        ...options
    });
    const orgs = base.service;

    // An organization with an owner and the named members (everyone is a plain member unless promoted).
    async function makeOrg(name, ownerName, memberNames = []) {
        const owner = await base.register(ownerName);
        const org = await orgs.createOrg(owner, name);
        const members = {};
        for (const m of memberNames) {
            members[m] = await base.register(m);
            await orgs.addMember(owner, org.id, members[m].username);
        }
        return { org, owner, ...members };
    }
    const promote = (owner, orgId, user) => orgs.setRole(owner, orgId, user.userId, "admin");
    return { ...base, repo: base.repo, collabRepo: repo, collab, orgs, makeOrg, promote };
}

/** One test per available backend, like backendTest but with the collab service wired in. */
export function collabTest(name, fn, options = {}) {
    test(`[memory] ${name}`, async () => fn(await collabContext(setup(), options)));
    test(`[postgres] ${name}`, { skip: !TEST_DATABASE_URL && "set TEST_DATABASE_URL" }, async () => fn(await collabContext(await setupPg(), options)));
}

export const rejectsWith = async (promise, status, code) => {
    try {
        await promise;
    } catch (error) {
        if (error.status !== status || (code && error.code !== code)) {
            throw new Error(`expected ${status}${code ? ` ${code}` : ""}, got ${error.status} ${error.code} (${error.message})`);
        }
        return error;
    }
    throw new Error(`expected rejection with ${status}`);
};
