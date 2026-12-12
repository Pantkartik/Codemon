import { PROJECT_LIMIT_PER_ORG, TEAM_LIMIT_PER_ORG } from "../config.js";
import { badRequest, conflict, forbidden, notFound } from "../orgs/errors.js";
import {
    PROJECT_ROLES, TEAM_ROLES, TEAM_ASSIGNMENT_ROLES,
    canInOrg, canInProject, canManageTeamRoster, effectiveProjectRole, isOrgAdmin, isProjectRole, isTeamRole
} from "./access.js";
import { decodeCursor, pageSize, paginate } from "./cursor.js";
import { clean, cleanText, parseDate } from "./text.js";

// Timeline filter groups, as event type prefixes.
const EVENT_CATEGORIES = {
    project: ["project."],
    people: ["member.", "team."],
    milestones: ["milestone.", "task."],
    bugs: ["bug."]
};
import { createMilestoneUseCases } from "./milestones.js";
import { createBugUseCases } from "./bugs.js";

const TEAM_NAME = /^[\p{L}\p{N} ._-]{2,48}$/u;
const PROJECT_NAME = /^[^\p{C}]{3,64}$/u;
const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,5}$/;
const missingTeam = () => notFound("Team not found.");
const missingProject = () => notFound("Project not found.");

/**
 * Teams and projects. Pure business rules: no HTTP, no SQL.
 *
 * Authorization is centralized in three helpers so no use-case can forget it:
 *   requireOrgMember  - not in the org means 404, for everything
 *   loadProject       - resolves the caller's effective project role; no role means 404
 *   authorize / allow - checks a named permission from access.js
 * Every repository call is scoped by organization id as well as the resource id,
 * so an id belonging to another organization is simply not found.
 *
 * `getOrgMembership(orgId, userId)` returns { role, username } or null.
 * `orgEvents` is the organization service's emitter; removed members and deleted
 * organizations are purged from the memory repository through it.
 */
export function createCollabService({
    repo, getOrgMembership, listOrgMembers, orgEvents, now = () => new Date(),
    projectLimit = PROJECT_LIMIT_PER_ORG, teamLimit = TEAM_LIMIT_PER_ORG,
    milestoneLimits = {}, bugLimits = {}
}) {
    // Cleanup after "member-removed" and "org-deleted" runs in the background (events are synchronous).
    // Authorization never depends on it: a removed member fails the org-membership check immediately.
    // `idle()` resolves when all cleanups so far have finished, for tests and graceful shutdown.
    const pending = new Set();
    const track = (promise) => {
        const p = promise.catch((e) => console.error(`collab cleanup failed: ${e.message}`)).finally(() => pending.delete(p));
        pending.add(p);
    };
    orgEvents?.on("member-removed", ({ orgId, userId }) => track(repo.purgeUser(orgId, userId)));
    orgEvents?.on("org-deleted", ({ orgId }) => track(repo.purgeOrg(orgId)));

    async function requireOrgMember(user, orgId) {
        const membership = await getOrgMembership(orgId, user.userId);
        // 404 rather than 403: do not reveal that an organization exists.
        if (!membership) throw notFound("Organization not found.");
        return membership;
    }

    async function requireOrgPermission(user, orgId, permission) {
        const membership = await requireOrgMember(user, orgId);
        if (!canInOrg(membership.role, permission)) throw forbidden();
        return membership;
    }

    // Everything a project use-case needs, or 404 when the caller has no access at all.
    async function loadProject(user, orgId, projectId) {
        const org = await requireOrgMember(user, orgId);
        const row = await repo.getAccess(orgId, projectId, user.userId);
        const role = row && effectiveProjectRole({ orgRole: org.role, directRole: row.directRole, teamRoles: row.teamRoles });
        if (!row || !role) throw missingProject();
        return { project: row.project, role, orgRole: org.role };
    }

    const allow = (ctx, permission) => {
        if (!canInProject(ctx.role, permission)) throw forbidden();
    };
    // Archived projects are read-only; unarchive is the one write that is allowed.
    const writable = (ctx) => {
        if (ctx.project.status === "archived") throw conflict("This project is archived. Unarchive it to make changes.", "project_archived");
    };
    const ref = (row) => ({ userId: row.userId, username: row.username, role: row.role });
    const actorOf = (user) => ({ actorId: user.userId, actorName: user.username });

    const projectView = (project, role) => ({
        id: project.id, key: project.key, name: project.name, description: project.description,
        status: project.status, createdAt: project.createdAt, archivedAt: project.archivedAt, myRole: role
    });
    const teamView = (team) => ({
        id: team.id, name: team.name, description: team.description, memberCount: team.memberCount, createdAt: team.createdAt
    });
    const memberView = (m) => ({ userId: m.userId, username: m.username, role: m.role, addedAt: m.addedAt });

    async function withDuplicate(promise, message, code) {
        try { return await promise; } catch (error) {
            if (error?.code === "DUPLICATE") throw conflict(message, code);
            throw error;
        }
    }

    function parseProjectFields({ name, key, description }, { creating }) {
        const out = {};
        if (name !== undefined || creating) {
            out.name = clean(name);
            if (!PROJECT_NAME.test(out.name)) throw badRequest("Project name must be 3-64 characters.");
        }
        if (creating) {
            out.key = String(key ?? "").trim().toUpperCase();
            if (!PROJECT_KEY.test(out.key)) throw badRequest("Key must be 2-6 characters, start with a letter, and use only letters and numbers.");
        }
        if (description !== undefined || creating) out.description = cleanText(description, 2000, "Description");
        return out;
    }

    // The effective project role of any user (not only the caller), or null.
    async function roleOf(orgId, projectId, userId) {
        const org = await getOrgMembership(orgId, userId);
        if (!org) return null;
        const row = await repo.getAccess(orgId, projectId, userId);
        return row ? effectiveProjectRole({ orgRole: org.role, directRole: row.directRole, teamRoles: row.teamRoles }) : null;
    }
    // Everyone who can currently open the project: org owners and admins plus anyone with a direct or team grant.
    async function listAudience(orgId, projectId) {
        const [members, grants] = await Promise.all([listOrgMembers(orgId), repo.listProjectGrants(orgId, projectId)]);
        const granted = new Set(grants);
        return members.filter((m) => isOrgAdmin(m.role) || granted.has(m.userId)).map((m) => ({ userId: m.userId, username: m.username }));
    }
    const bugCases = createBugUseCases({ repo, loadProject, allow, writable, actorOf, now, roleOf, listAudience, limits: bugLimits });
    const milestoneCases = createMilestoneUseCases({ repo, loadProject, allow, writable, actorOf, now, limits: milestoneLimits });

    return {
        idle: () => Promise.all([...pending]).then(() => undefined),
        ...milestoneCases,
        ...bugCases,
        // =========================== teams ===========================
        async createTeam(user, orgId, { name, description } = {}) {
            await requireOrgPermission(user, orgId, "teams:create");
            const cleaned = clean(name);
            if (!TEAM_NAME.test(cleaned)) throw badRequest("Team name must be 2-48 characters: letters, numbers, spaces, . _ -");
            const text = cleanText(description, 500, "Description");
            if ((await repo.countTeams(orgId)) >= teamLimit) throw conflict(`An organization can have at most ${teamLimit} teams.`, "team_limit");
            const team = await withDuplicate(
                repo.createTeam({ orgId, name: cleaned, description: text, createdBy: user.userId }),
                "A team with that name already exists.", "team_exists");
            return teamView(team);
        },

        async listTeams(user, orgId, { limit, cursor } = {}) {
            await requireOrgMember(user, orgId);
            const size = pageSize(limit);
            const rows = await repo.listTeams({ orgId, limit: size + 1, after: decodeCursor(cursor) });
            const { page, nextCursor } = paginate(rows, size);
            return { items: page.map(teamView), nextCursor };
        },

        async getTeam(user, orgId, teamId) {
            const org = await requireOrgMember(user, orgId);
            const team = await repo.getTeam(orgId, teamId);
            if (!team) throw missingTeam();
            const mine = await repo.getTeamMember(orgId, teamId, user.userId);
            return { ...teamView(team), myRole: mine?.role ?? null, canManage: canManageTeamRoster(org.role, mine?.role) };
        },

        async updateTeam(user, orgId, teamId, { name, description } = {}) {
            await requireOrgPermission(user, orgId, "teams:edit");
            const patch = {};
            if (name !== undefined) {
                patch.name = clean(name);
                if (!TEAM_NAME.test(patch.name)) throw badRequest("Team name must be 2-48 characters: letters, numbers, spaces, . _ -");
            }
            if (description !== undefined) patch.description = cleanText(description, 500, "Description");
            const team = await withDuplicate(repo.updateTeam(orgId, teamId, patch), "A team with that name already exists.", "team_exists");
            if (!team) throw missingTeam();
            return teamView(team);
        },

        async deleteTeam(user, orgId, teamId) {
            await requireOrgPermission(user, orgId, "teams:delete");
            if (!(await repo.deleteTeam({ orgId, teamId, ...actorOf(user) }))) throw missingTeam();
        },

        async listTeamMembers(user, orgId, teamId) {
            await requireOrgMember(user, orgId);
            if (!(await repo.getTeam(orgId, teamId))) throw missingTeam();
            return (await repo.listTeamMembers(orgId, teamId)).map(memberView);
        },

        // Org admins and the team's own lead may manage the roster. Only org admins may appoint or remove leads.
        async addTeamMember(user, orgId, teamId, { userId, role = TEAM_ROLES.MEMBER } = {}) {
            const { orgRole } = await rosterActor(user, orgId, teamId);
            if (!isTeamRole(role)) throw badRequest("Role must be lead or member.");
            if (role === TEAM_ROLES.LEAD && !canInOrg(orgRole, "teams:set-lead")) throw forbidden("Only an organization admin can appoint a team lead.");
            const target = await requireOrgMemberTarget(orgId, userId);
            const outcome = await repo.addTeamMember({ orgId, teamId, userId, username: target.username, role });
            if (outcome === "exists") throw conflict("Already on this team.", "already_member");
            if (outcome === "missing") throw missingTeam();
            return { userId, username: target.username, role };
        },

        async setTeamMemberRole(user, orgId, teamId, userId, role) {
            await requireOrgPermission(user, orgId, "teams:set-lead");
            if (!isTeamRole(role)) throw badRequest("Role must be lead or member.");
            if (!(await repo.getTeam(orgId, teamId))) throw missingTeam();
            if (!(await repo.setTeamMemberRole(orgId, teamId, userId, role))) throw notFound("Team member not found.");
            return { userId, role };
        },

        async removeTeamMember(user, orgId, teamId, userId) {
            const { orgRole } = await rosterActor(user, orgId, teamId, { allowSelf: userId });
            const target = await repo.getTeamMember(orgId, teamId, userId);
            if (!target) throw notFound("Team member not found.");
            const selfLeave = userId === user.userId;
            if (!selfLeave && target.role === TEAM_ROLES.LEAD && !isOrgAdmin(orgRole)) {
                throw forbidden("Only an organization admin can remove a team lead.");
            }
            await repo.removeTeamMember(orgId, teamId, userId);
        },

        // =========================== projects ===========================
        async createProject(user, orgId, input = {}) {
            await requireOrgPermission(user, orgId, "projects:create");
            const fields = parseProjectFields(input, { creating: true });
            if ((await repo.countProjects(orgId)) >= projectLimit) throw conflict(`An organization can have at most ${projectLimit} projects.`, "project_limit");
            const project = await withDuplicate(
                repo.createProject({
                    orgId, ...fields, createdBy: user.userId, creatorName: user.username,
                    event: { ...actorOf(user), type: "project.created", payload: { key: fields.key, name: fields.name } }
                }),
                `The key ${fields.key} is already used by another project in this organization.`, "project_key_exists");
            return projectView(project, PROJECT_ROLES.LEAD);
        },

        async listProjects(user, orgId, { status = "active", limit, cursor } = {}) {
            const org = await requireOrgMember(user, orgId);
            if (!["active", "archived", "all"].includes(status)) throw badRequest("status must be active, archived or all.");
            const size = pageSize(limit);
            const rows = await repo.listProjects({
                orgId, userId: user.userId, all: isOrgAdmin(org.role), status: status === "all" ? null : status,
                limit: size + 1, after: decodeCursor(cursor)
            });
            const { page, nextCursor } = paginate(rows, size, (row) => row.project);
            return {
                items: page.map((row) => projectView(row.project, effectiveProjectRole({ orgRole: org.role, directRole: row.directRole, teamRoles: row.teamRoles }))),
                nextCursor
            };
        },

        async getProject(user, orgId, projectId) {
            const ctx = await loadProject(user, orgId, projectId);
            return projectView(ctx.project, ctx.role);
        },

        async updateProject(user, orgId, projectId, input = {}) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:edit");
            writable(ctx);
            if (input.key !== undefined) throw badRequest("A project key cannot be changed.");
            const patch = parseProjectFields(input, { creating: false });
            const changed = Object.keys(patch).filter((field) => patch[field] !== ctx.project[field]);
            if (!changed.length) return projectView(ctx.project, ctx.role);
            const updated = await repo.updateProject({
                orgId, projectId, patch,
                event: { ...actorOf(user), type: "project.updated", payload: { changed, name: patch.name ?? ctx.project.name } }
            });
            return projectView(updated, ctx.role);
        },

        async archiveProject(user, orgId, projectId) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:archive");
            if (ctx.project.status === "archived") return projectView(ctx.project, ctx.role);
            const updated = await repo.setProjectStatus({
                orgId, projectId, status: "archived", now: now(), event: { ...actorOf(user), type: "project.archived", payload: {} }
            });
            return projectView(updated, ctx.role);
        },

        async unarchiveProject(user, orgId, projectId) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:archive");
            if (ctx.project.status === "active") return projectView(ctx.project, ctx.role);
            const updated = await repo.setProjectStatus({
                orgId, projectId, status: "active", now: now(), event: { ...actorOf(user), type: "project.unarchived", payload: {} }
            });
            return projectView(updated, ctx.role);
        },

        // ---- members ----
        async listProjectMembers(user, orgId, projectId) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:view");
            return (await repo.listProjectMembers(orgId, projectId)).map(memberView);
        },

        async addProjectMember(user, orgId, projectId, { userId, role = PROJECT_ROLES.CONTRIBUTOR } = {}) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:members");
            writable(ctx);
            if (!isProjectRole(role)) throw badRequest("Role must be lead, contributor, tester or viewer.");
            const target = await requireOrgMemberTarget(orgId, userId);
            const outcome = await repo.addProjectMember({
                orgId, projectId, userId, username: target.username, role,
                event: { ...actorOf(user), type: "member.added", payload: { userId, username: target.username, role } }
            });
            if (outcome === "exists") throw conflict("Already a member of this project.", "already_member");
            if (outcome === "missing") throw notFound("Member not found in this organization.");
            return { userId, username: target.username, role };
        },

        async setProjectMemberRole(user, orgId, projectId, userId, role) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:members");
            writable(ctx);
            if (!isProjectRole(role)) throw badRequest("Role must be lead, contributor, tester or viewer.");
            const target = await repo.getProjectMember(orgId, projectId, userId);
            if (!target) throw notFound("Project member not found.");
            if (target.role === role) return { userId, role };
            await repo.setProjectMemberRole({
                orgId, projectId, userId, role,
                event: { ...actorOf(user), type: "member.role_changed", payload: { userId, username: target.username, from: target.role, to: role } }
            });
            return { userId, role };
        },

        async removeProjectMember(user, orgId, projectId, userId) {
            const ctx = await loadProject(user, orgId, projectId);
            // Anyone may step down from a project themselves; removing others takes project:members.
            if (userId !== user.userId) allow(ctx, "project:members");
            writable(ctx);
            const target = await repo.getProjectMember(orgId, projectId, userId);
            if (!target) throw notFound("Project member not found.");
            await repo.removeProjectMember({
                orgId, projectId, userId,
                event: { ...actorOf(user), type: "member.removed", payload: { userId, username: target.username, role: target.role } }
            });
        },

        // ---- team assignments ----
        async listProjectTeams(user, orgId, projectId) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:view");
            return (await repo.listProjectTeams(orgId, projectId)).map((t) => ({
                teamId: t.teamId, name: t.teamName, role: t.role, memberCount: t.memberCount, assignedAt: t.assignedAt
            }));
        },

        async assignTeam(user, orgId, projectId, { teamId, role = PROJECT_ROLES.CONTRIBUTOR } = {}) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:teams");
            writable(ctx);
            if (!TEAM_ASSIGNMENT_ROLES.includes(role)) throw badRequest("A team can be assigned as contributor, tester or viewer. Leads are individual people.");
            // Scoped by organization: a team id from another organization is just "not found".
            const team = typeof teamId === "string" ? await repo.getTeam(orgId, teamId) : null;
            if (!team) throw missingTeam();
            const outcome = await repo.assignTeam({
                orgId, projectId, teamId, role,
                event: { ...actorOf(user), type: "team.assigned", payload: { teamId, teamName: team.name, role } }
            });
            if (outcome === "exists") throw conflict("That team is already assigned to this project.", "already_assigned");
            if (outcome === "missing") throw missingTeam();
            return { teamId, name: team.name, role };
        },

        async setTeamAssignmentRole(user, orgId, projectId, teamId, role) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:teams");
            writable(ctx);
            if (!TEAM_ASSIGNMENT_ROLES.includes(role)) throw badRequest("A team can be assigned as contributor, tester or viewer.");
            const team = await repo.getTeam(orgId, teamId);
            if (!team) throw missingTeam();
            const ok = await repo.setTeamAssignmentRole({
                orgId, projectId, teamId, role,
                event: { ...actorOf(user), type: "team.role_changed", payload: { teamId, teamName: team.name, role } }
            });
            if (!ok) throw notFound("That team is not assigned to this project.");
            return { teamId, role };
        },

        async unassignTeam(user, orgId, projectId, teamId) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:teams");
            writable(ctx);
            const team = await repo.getTeam(orgId, teamId);
            if (!team) throw missingTeam();
            const ok = await repo.unassignTeam({
                orgId, projectId, teamId,
                event: { ...actorOf(user), type: "team.unassigned", payload: { teamId, teamName: team.name, reason: "removed" } }
            });
            if (!ok) throw notFound("That team is not assigned to this project.");
        },

        // ---- history ----
        async listProjectEvents(user, orgId, projectId, { limit, before, category, actorId, from, to } = {}) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:view");
            const size = pageSize(limit);
            let beforeId = null;
            if (before !== undefined && before !== "") {
                beforeId = Number(before);
                if (!Number.isSafeInteger(beforeId) || beforeId < 1) throw badRequest("Invalid cursor.", "bad_cursor");
            }
            // Filters narrow what is read; they never widen it, and access was already checked above.
            let prefixes = null;
            if (category !== undefined && category !== "" && category !== "all") {
                prefixes = EVENT_CATEGORIES[category];
                if (!prefixes) throw badRequest(`Category must be one of ${Object.keys(EVENT_CATEGORIES).join(", ")}.`, "bad_filter");
            }
            if (actorId !== undefined && actorId !== "" && (typeof actorId !== "string" || actorId.length > 64)) throw badRequest("Invalid person filter.", "bad_filter");
            const fromDate = parseDate(from ?? null, "From");
            const toDate = parseDate(to ?? null, "To");
            if (fromDate && toDate && fromDate > toDate) throw badRequest("From must not be after To.", "bad_filter");
            const since = fromDate ? `${fromDate}T00:00:00.000Z` : null;
            const until = toDate ? new Date(Date.parse(`${toDate}T00:00:00.000Z`) + 86_400_000).toISOString() : null;
            const rows = await repo.listEvents({ orgId, projectId, limit: size + 1, before: beforeId, prefixes, actorId: actorId || null, since, until });
            return {
                items: rows.slice(0, size).map((e) => ({
                    id: e.id, type: e.type, actorId: e.actorId, actor: e.actorName, payload: e.payload, createdAt: e.createdAt
                })),
                nextCursor: rows.length > size ? String(rows[size - 1].id) : null
            };
        }
    };

    // ---- helpers that need closure access ----
    async function requireOrgMemberTarget(orgId, userId) {
        // The target must already belong to this organization. Ids come from the client, so this check is what stops
        // a project or team from holding someone outside the org (the composite foreign keys back it up in SQL).
        const target = typeof userId === "string" ? await getOrgMembership(orgId, userId) : null;
        if (!target) throw notFound("Member not found in this organization.");
        return target;
    }

    async function rosterActor(user, orgId, teamId, { allowSelf } = {}) {
        const org = await requireOrgMember(user, orgId);
        if (!(await repo.getTeam(orgId, teamId))) throw missingTeam();
        const mine = await repo.getTeamMember(orgId, teamId, user.userId);
        const manages = canManageTeamRoster(org.role, mine?.role);
        if (!manages && !(allowSelf && allowSelf === user.userId)) throw forbidden();
        return { orgRole: org.role };
    }
}
