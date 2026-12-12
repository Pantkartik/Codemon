import { EventEmitter } from "node:events";
import {
    ORG_MEMBER_LIMIT, INVITE_DEFAULT_TTL_HOURS, INVITE_MAX_TTL_HOURS, INVITE_MAX_USES
} from "../config.js";
import { badRequest, conflict, forbidden, notFound } from "./errors.js";
import { ROLES, can, canActOn, isRole } from "./roles.js";
import { generateOrgCode, normalizeOrgCode, generateInviteToken, hashInviteToken } from "./codes.js";

const NAME_PATTERN = /^[\p{L}\p{N} ._-]{3,48}$/u;
const INVALID_JOIN = "That code or link is invalid, expired, or has been revoked.";

/**
 * Organization use-cases. Pure business rules: no HTTP, no database driver.
 * Emits "member-removed" and "org-deleted" so the realtime layer can evict
 * sockets without this module knowing about sockets.
 */
export function createOrgService({
    repo,
    findUserByUsername,
    memberLimit = ORG_MEMBER_LIMIT,
    now = () => new Date(),
    events = new EventEmitter()
}) {
    async function requireMembership(user, orgId) {
        const membership = await repo.getMembership(orgId, user.userId);
        // 404 rather than 403: do not reveal that an organization exists.
        if (!membership) throw notFound("Organization not found.");
        return membership;
    }

    async function requirePermission(user, orgId, permission) {
        const membership = await requireMembership(user, orgId);
        if (!can(membership.role, permission)) throw forbidden();
        return membership;
    }

    async function admit(org, user, role = ROLES.MEMBER) {
        const outcome = await repo.tryAddMember({
            orgId: org.id, userId: user.userId, username: user.username, role, limit: memberLimit
        });
        if (outcome === "exists") throw conflict("Already a member of this organization.", "already_member");
        if (outcome === "full") throw conflict(`This organization has reached its limit of ${memberLimit} members.`, "org_full");
        if (outcome === "missing") throw notFound("Organization not found.");
    }

    const publicOrg = (org, role) => ({
        id: org.id, name: org.name, memberCount: org.memberCount, memberLimit, role
    });

    return {
        events,
        memberLimit,

        async createOrg(user, name) {
            const cleaned = String(name ?? "").trim().replace(/\s+/g, " ");
            if (!NAME_PATTERN.test(cleaned)) {
                throw badRequest("Name must be 3-48 characters: letters, numbers, spaces, . _ -");
            }
            const org = await repo.createOrg({
                name: cleaned, ownerId: user.userId, ownerName: user.username, code: generateOrgCode()
            });
            return publicOrg(org, ROLES.OWNER);
        },

        async listMine(user) {
            const rows = await repo.listOrgsForUser(user.userId);
            return rows.map((org) => publicOrg(org, org.role));
        },

        async getOrg(user, orgId) {
            const membership = await requireMembership(user, orgId);
            const org = await repo.getOrg(orgId);
            const view = publicOrg(org, membership.role);
            // The join code is only shown to people who may rotate it.
            if (can(membership.role, "code:rotate")) view.code = org.code;
            return view;
        },

        async listMembers(user, orgId) {
            await requirePermission(user, orgId, "org:view");
            const rows = await repo.listMembers(orgId);
            return rows
                .sort((a, b) => a.joinedAt - b.joinedAt)
                .map(({ userId, username, role, joinedAt }) => ({ userId, username, role, joinedAt }));
        },

        async joinByCode(user, code) {
            const normalized = normalizeOrgCode(code);
            const org = normalized && (await repo.getOrgByCode(normalized));
            if (!org) throw notFound(INVALID_JOIN);
            await admit(org, user);
            return publicOrg(await repo.getOrg(org.id), ROLES.MEMBER);
        },

        async createInvite(user, orgId, { ttlHours, maxUses } = {}) {
            await requirePermission(user, orgId, "invites:manage");
            const ttl = ttlHours ?? INVITE_DEFAULT_TTL_HOURS;
            const uses = maxUses ?? 1;
            if (!Number.isInteger(ttl) || ttl < 1 || ttl > INVITE_MAX_TTL_HOURS) {
                throw badRequest(`Expiry must be between 1 and ${INVITE_MAX_TTL_HOURS} hours.`);
            }
            if (!Number.isInteger(uses) || uses < 1 || uses > INVITE_MAX_USES) {
                throw badRequest(`Max uses must be between 1 and ${INVITE_MAX_USES}.`);
            }
            const token = generateInviteToken();
            const invite = await repo.createInvite({
                orgId, tokenHash: hashInviteToken(token), createdBy: user.userId,
                expiresAt: new Date(now().getTime() + ttl * 3_600_000), maxUses: uses
            });
            // The raw token is returned exactly once and never stored.
            return { id: invite.id, token, expiresAt: invite.expiresAt, maxUses: invite.maxUses };
        },

        async listInvites(user, orgId) {
            await requirePermission(user, orgId, "invites:manage");
            const t = now();
            return (await repo.listInvites(orgId)).map((i) => ({
                id: i.id, uses: i.uses, maxUses: i.maxUses, expiresAt: i.expiresAt, createdAt: i.createdAt,
                status: i.revokedAt ? "revoked" : i.expiresAt <= t ? "expired" : i.uses >= i.maxUses ? "used" : "active"
            }));
        },

        async revokeInvite(user, orgId, inviteId) {
            await requirePermission(user, orgId, "invites:manage");
            if (!(await repo.revokeInvite(orgId, inviteId, now()))) throw notFound("Invite not found.");
        },

        async joinByInvite(user, token) {
            const invite = await repo.getInviteByHash(hashInviteToken(token));
            if (!invite) throw notFound(INVALID_JOIN);
            const org = await repo.getOrg(invite.orgId);
            if (!org) throw notFound(INVALID_JOIN);
            // Already a member: do not burn a use.
            if (await repo.getMembership(org.id, user.userId)) {
                throw conflict("Already a member of this organization.", "already_member");
            }
            if (!(await repo.consumeInvite(invite.id, now()))) throw notFound(INVALID_JOIN);
            try {
                await admit(org, user);
            } catch (error) {
                await repo.releaseInvite(invite.id);
                throw error;
            }
            return publicOrg(await repo.getOrg(org.id), ROLES.MEMBER);
        },

        async addMember(user, orgId, username) {
            await requirePermission(user, orgId, "members:add");
            const target = await findUserByUsername(String(username ?? "").trim());
            if (!target) throw notFound("No verified user with that username.");
            const org = await repo.getOrg(orgId);
            await admit(org, target);
            return { userId: target.userId, username: target.username, role: ROLES.MEMBER };
        },

        async removeMember(user, orgId, targetUserId) {
            const actor = await requirePermission(user, orgId, "members:remove");
            const target = await repo.getMembership(orgId, targetUserId);
            if (!target) throw notFound("Member not found.");
            if (target.userId === actor.userId) throw badRequest("Use leave to remove yourself.");
            if (!canActOn(actor.role, target.role)) throw forbidden("You cannot remove someone of equal or higher rank.");
            await repo.removeMember(orgId, targetUserId);
            events.emit("member-removed", { orgId, userId: targetUserId });
        },

        async leave(user, orgId) {
            const membership = await requireMembership(user, orgId);
            if (!can(membership.role, "org:leave")) {
                throw forbidden("The owner cannot leave. Delete the organization instead.");
            }
            await repo.removeMember(orgId, user.userId);
            events.emit("member-removed", { orgId, userId: user.userId });
        },

        async setRole(user, orgId, targetUserId, role) {
            if (role !== ROLES.ADMIN && role !== ROLES.MEMBER) throw badRequest("Role must be admin or member.");
            const permission = role === ROLES.ADMIN ? "members:promote" : "members:demote";
            const actor = await requirePermission(user, orgId, permission);
            const target = await repo.getMembership(orgId, targetUserId);
            if (!target || !isRole(target.role)) throw notFound("Member not found.");
            if (target.role === role) return { userId: targetUserId, role };
            if (!canActOn(actor.role, target.role)) throw forbidden("You cannot change the role of someone of equal or higher rank.");
            await repo.setRole(orgId, targetUserId, role);
            events.emit("role-changed", { orgId, userId: targetUserId, role });
            return { userId: targetUserId, role };
        },

        async rotateCode(user, orgId) {
            await requirePermission(user, orgId, "code:rotate");
            const code = generateOrgCode();
            await repo.setOrgCode(orgId, code);
            return { code };
        },

        async deleteOrg(user, orgId) {
            await requirePermission(user, orgId, "org:delete");
            await repo.deleteOrg(orgId);
            events.emit("org-deleted", { orgId });
        },

        // Used by the realtime layer to authorize a socket for an org workspace.
        async canCollaborate(userId, orgId) {
            const membership = await repo.getMembership(orgId, userId);
            return Boolean(membership && can(membership.role, "org:collaborate"));
        }
    };
}
