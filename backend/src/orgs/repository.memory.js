import { randomUUID } from "node:crypto";

// In-memory repository. Used by unit tests and as the executable specification
// of the repository contract implemented by repository.mongo.js.
export function createMemoryRepository() {
    const orgs = new Map();
    const members = new Map(); // `${orgId}:${userId}` -> membership
    const invites = new Map();
    const key = (orgId, userId) => `${orgId}:${userId}`;

    return {
        async createOrg({ name, ownerId, ownerName, code }) {
            const org = { id: randomUUID(), name, code, ownerId, memberCount: 1, createdAt: new Date() };
            orgs.set(org.id, org);
            members.set(key(org.id, ownerId), {
                orgId: org.id, userId: ownerId, username: ownerName, role: "owner", joinedAt: new Date()
            });
            return { ...org };
        },
        async getOrg(id) {
            const org = orgs.get(id);
            return org ? { ...org } : null;
        },
        async getOrgByCode(code) {
            for (const org of orgs.values()) if (org.code === code) return { ...org };
            return null;
        },
        async setOrgCode(id, code) {
            const org = orgs.get(id);
            if (org) org.code = code;
        },
        async deleteOrg(id) {
            orgs.delete(id);
            for (const k of [...members.keys()]) if (k.startsWith(`${id}:`)) members.delete(k);
            for (const [k, inv] of invites) if (inv.orgId === id) invites.delete(k);
        },
        async listOrgsForUser(userId) {
            return [...members.values()]
                .filter((m) => m.userId === userId)
                .map((m) => ({ ...orgs.get(m.orgId), role: m.role }));
        },

        async getMembership(orgId, userId) {
            const m = members.get(key(orgId, userId));
            return m ? { ...m } : null;
        },
        async listMembers(orgId) {
            return [...members.values()].filter((m) => m.orgId === orgId).map((m) => ({ ...m }));
        },
        // Atomic with respect to the member limit: returns "added" | "full" | "exists".
        async tryAddMember({ orgId, userId, username, role, limit }) {
            const org = orgs.get(orgId);
            if (!org) return "missing";
            if (members.has(key(orgId, userId))) return "exists";
            if (org.memberCount >= limit) return "full";
            org.memberCount += 1;
            members.set(key(orgId, userId), { orgId, userId, username, role, joinedAt: new Date() });
            return "added";
        },
        async removeMember(orgId, userId) {
            if (!members.delete(key(orgId, userId))) return false;
            const org = orgs.get(orgId);
            if (org) org.memberCount -= 1;
            return true;
        },
        async setRole(orgId, userId, role) {
            const m = members.get(key(orgId, userId));
            if (m) m.role = role;
        },

        async createInvite({ orgId, tokenHash, createdBy, expiresAt, maxUses }) {
            const invite = {
                id: randomUUID(), orgId, tokenHash, createdBy, expiresAt, maxUses,
                uses: 0, revokedAt: null, createdAt: new Date()
            };
            invites.set(invite.id, invite);
            return { ...invite };
        },
        async listInvites(orgId) {
            return [...invites.values()].filter((i) => i.orgId === orgId).map((i) => ({ ...i }));
        },
        async getInviteByHash(tokenHash) {
            for (const i of invites.values()) if (i.tokenHash === tokenHash) return { ...i };
            return null;
        },
        async revokeInvite(orgId, inviteId, now) {
            const invite = invites.get(inviteId);
            if (!invite || invite.orgId !== orgId || invite.revokedAt) return false;
            invite.revokedAt = now;
            return true;
        },
        // Atomically claim one use. Returns false when revoked, expired or exhausted.
        async consumeInvite(inviteId, now) {
            const i = invites.get(inviteId);
            if (!i || i.revokedAt || i.expiresAt <= now || i.uses >= i.maxUses) return false;
            i.uses += 1;
            return true;
        },
        async releaseInvite(inviteId) {
            const i = invites.get(inviteId);
            if (i && i.uses > 0) i.uses -= 1;
        }
    };
}
