import { randomUUID } from "node:crypto";

const duplicate = () => Object.assign(new Error("duplicate"), { code: "DUPLICATE" });
const byNewest = (a, b) => (b.createdAt - a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
// Keyset position: strictly "older" than the cursor in (createdAt desc, id desc) order.
const afterCursor = (after) => (row) => !after || row.createdAt < after.createdAt || (row.createdAt.getTime() === after.createdAt.getTime() && row.id < after.id);

/**
 * In-memory repository for teams, projects and the project event log. It is the
 * executable specification of the contract implemented by repository.pg.js and is
 * what the fast unit tests run against. It also emulates what PostgreSQL's
 * composite foreign keys guarantee, via purgeUser and purgeOrg, which the service
 * calls when the organization emits "member-removed" and "org-deleted".
 *
 * Every mutating method takes an optional `event` that is recorded atomically
 * with the change (in PostgreSQL, in the same transaction).
 */
export function createMemoryCollabRepository() {
    const teams = new Map();
    const teamMembers = new Map(); // `${teamId}:${userId}`
    const projects = new Map();
    const projectMembers = new Map(); // `${projectId}:${userId}`
    const projectTeams = new Map(); // `${projectId}:${teamId}`
    const milestones = new Map();
    const tasks = new Map();
    const events = [];
    let eventSeq = 0;

    const k = (a, b) => `${a}:${b}`;
    const inOrg = (orgId) => (row) => row.orgId === orgId;
    const record = (orgId, projectId, event) => {
        if (!event) return;
        eventSeq += 1;
        events.push({
            id: eventSeq, orgId, projectId, actorId: event.actorId ?? null, actorName: event.actorName ?? null,
            type: event.type, payload: structuredClone(event.payload ?? {}), createdAt: new Date()
        });
    };
    const copy = (row) => (row ? { ...row } : null);

    const teamView = (t) => ({ ...t, memberCount: [...teamMembers.values()].filter((m) => m.teamId === t.id).length });
    const projectView = (p) => ({ ...p });
    const milestoneView = (m) => {
        const mine = [...tasks.values()].filter((t) => t.milestoneId === m.id);
        return { ...m, taskTotal: mine.length, taskDone: mine.filter((t) => t.done).length };
    };

    function accessRow(project, userId) {
        const direct = projectMembers.get(k(project.id, userId));
        const teamRoles = [...projectTeams.values()]
            .filter((pt) => pt.projectId === project.id && teamMembers.has(k(pt.teamId, userId)))
            .map((pt) => pt.role);
        return { project: projectView(project), directRole: direct?.role ?? null, teamRoles };
    }

    return {
        // ---- teams ----
        async countTeams(orgId) { return [...teams.values()].filter(inOrg(orgId)).length; },
        async createTeam({ orgId, name, description, createdBy }) {
            for (const t of teams.values()) if (t.orgId === orgId && t.name.toLowerCase() === name.toLowerCase()) throw duplicate();
            const team = { id: randomUUID(), orgId, name, description, createdBy, createdAt: new Date() };
            teams.set(team.id, team);
            return teamView(team);
        },
        async getTeam(orgId, teamId) {
            const t = teams.get(teamId);
            return t && t.orgId === orgId ? teamView(t) : null;
        },
        async listTeams({ orgId, limit, after }) {
            return [...teams.values()].filter(inOrg(orgId)).filter(afterCursor(after)).sort(byNewest).slice(0, limit).map(teamView);
        },
        async updateTeam(orgId, teamId, patch) {
            const t = teams.get(teamId);
            if (!t || t.orgId !== orgId) return null;
            const name = patch.name ?? t.name;
            for (const o of teams.values()) if (o.id !== t.id && o.orgId === orgId && o.name.toLowerCase() === name.toLowerCase()) throw duplicate();
            Object.assign(t, { name, description: patch.description ?? t.description });
            return teamView(t);
        },
        async deleteTeam({ orgId, teamId, actorId, actorName }) {
            const t = teams.get(teamId);
            if (!t || t.orgId !== orgId) return false;
            for (const pt of [...projectTeams.values()].filter((x) => x.teamId === teamId)) {
                record(orgId, pt.projectId, { type: "team.unassigned", actorId, actorName, payload: { teamId, teamName: t.name, reason: "team_deleted" } });
                projectTeams.delete(k(pt.projectId, teamId));
            }
            for (const key of [...teamMembers.keys()]) if (key.startsWith(`${teamId}:`)) teamMembers.delete(key);
            teams.delete(teamId);
            return true;
        },
        async listTeamMembers(orgId, teamId) {
            return [...teamMembers.values()].filter((m) => m.teamId === teamId && m.orgId === orgId).map(copy);
        },
        async getTeamMember(orgId, teamId, userId) {
            const m = teamMembers.get(k(teamId, userId));
            return m && m.orgId === orgId ? copy(m) : null;
        },
        async addTeamMember({ orgId, teamId, userId, username, role }) {
            if (teamMembers.has(k(teamId, userId))) return "exists";
            teamMembers.set(k(teamId, userId), { teamId, orgId, userId, username, role, addedAt: new Date() });
            return "added";
        },
        async setTeamMemberRole(orgId, teamId, userId, role) {
            const m = teamMembers.get(k(teamId, userId));
            if (!m || m.orgId !== orgId) return false;
            m.role = role;
            return true;
        },
        async removeTeamMember(orgId, teamId, userId) {
            const m = teamMembers.get(k(teamId, userId));
            if (!m || m.orgId !== orgId) return false;
            teamMembers.delete(k(teamId, userId));
            return true;
        },

        // ---- projects ----
        async countProjects(orgId) { return [...projects.values()].filter(inOrg(orgId)).length; },
        async createProject({ orgId, key, name, description, createdBy, creatorName, event }) {
            for (const p of projects.values()) if (p.orgId === orgId && p.key === key) throw duplicate();
            const project = { id: randomUUID(), orgId, key, name, description, status: "active", createdBy, createdAt: new Date(), archivedAt: null };
            projects.set(project.id, project);
            projectMembers.set(k(project.id, createdBy), {
                projectId: project.id, orgId, userId: createdBy, username: creatorName, role: "lead", addedAt: new Date()
            });
            record(orgId, project.id, event);
            return projectView(project);
        },
        // Returns { project, directRole, teamRoles } or null. Always scoped by organization.
        async getAccess(orgId, projectId, userId) {
            const p = projects.get(projectId);
            return p && p.orgId === orgId ? accessRow(p, userId) : null;
        },
        // `all` is true for org admins, who see every project; others see only projects they hold a grant on.
        async listProjects({ orgId, userId, all, status, limit, after }) {
            return [...projects.values()]
                .filter(inOrg(orgId))
                .filter((p) => !status || p.status === status)
                .filter(afterCursor(after))
                .sort(byNewest)
                .map((p) => accessRow(p, userId))
                .filter((row) => all || row.directRole || row.teamRoles.length)
                .slice(0, limit);
        },
        async updateProject({ orgId, projectId, patch, event }) {
            const p = projects.get(projectId);
            if (!p || p.orgId !== orgId) return null;
            Object.assign(p, { name: patch.name ?? p.name, description: patch.description ?? p.description });
            record(orgId, projectId, event);
            return projectView(p);
        },
        async setProjectStatus({ orgId, projectId, status, now, event }) {
            const p = projects.get(projectId);
            if (!p || p.orgId !== orgId) return null;
            p.status = status;
            p.archivedAt = status === "archived" ? now : null;
            record(orgId, projectId, event);
            return projectView(p);
        },

        // ---- project members ----
        async listProjectMembers(orgId, projectId) {
            return [...projectMembers.values()].filter((m) => m.projectId === projectId && m.orgId === orgId).map(copy);
        },
        async getProjectMember(orgId, projectId, userId) {
            const m = projectMembers.get(k(projectId, userId));
            return m && m.orgId === orgId ? copy(m) : null;
        },
        async addProjectMember({ orgId, projectId, userId, username, role, event }) {
            if (projectMembers.has(k(projectId, userId))) return "exists";
            projectMembers.set(k(projectId, userId), { projectId, orgId, userId, username, role, addedAt: new Date() });
            record(orgId, projectId, event);
            return "added";
        },
        async setProjectMemberRole({ orgId, projectId, userId, role, event }) {
            const m = projectMembers.get(k(projectId, userId));
            if (!m || m.orgId !== orgId) return false;
            m.role = role;
            record(orgId, projectId, event);
            return true;
        },
        async removeProjectMember({ orgId, projectId, userId, event }) {
            const m = projectMembers.get(k(projectId, userId));
            if (!m || m.orgId !== orgId) return false;
            projectMembers.delete(k(projectId, userId));
            record(orgId, projectId, event);
            return true;
        },

        // ---- team assignments ----
        async listProjectTeams(orgId, projectId) {
            return [...projectTeams.values()].filter((pt) => pt.projectId === projectId && pt.orgId === orgId).map((pt) => {
                const t = teams.get(pt.teamId);
                return { ...pt, teamName: t.name, memberCount: teamView(t).memberCount };
            });
        },
        async assignTeam({ orgId, projectId, teamId, role, event }) {
            const t = teams.get(teamId);
            if (!t || t.orgId !== orgId) return "missing"; // the composite foreign key in PostgreSQL
            if (projectTeams.has(k(projectId, teamId))) return "exists";
            projectTeams.set(k(projectId, teamId), { projectId, teamId, orgId, role, assignedAt: new Date() });
            record(orgId, projectId, event);
            return "added";
        },
        async setTeamAssignmentRole({ orgId, projectId, teamId, role, event }) {
            const pt = projectTeams.get(k(projectId, teamId));
            if (!pt || pt.orgId !== orgId) return false;
            pt.role = role;
            record(orgId, projectId, event);
            return true;
        },
        async unassignTeam({ orgId, projectId, teamId, event }) {
            const pt = projectTeams.get(k(projectId, teamId));
            if (!pt || pt.orgId !== orgId) return false;
            projectTeams.delete(k(projectId, teamId));
            record(orgId, projectId, event);
            return true;
        },

        // ---- milestones ----
        async countMilestones(orgId, projectId) {
            return [...milestones.values()].filter((m) => m.orgId === orgId && m.projectId === projectId).length;
        },
        async createMilestone({ orgId, projectId, title, description, dueDate, createdBy, event }) {
            const m = { id: randomUUID(), orgId, projectId, title, description, dueDate: dueDate ?? null, status: "open", createdBy, createdAt: new Date(), closedAt: null };
            milestones.set(m.id, m);
            record(orgId, projectId, event && { ...event, payload: { ...event.payload, milestoneId: m.id } });
            return milestoneView(m);
        },
        async getMilestone(orgId, projectId, milestoneId) {
            const m = milestones.get(milestoneId);
            return m && m.orgId === orgId && m.projectId === projectId ? milestoneView(m) : null;
        },
        async listMilestones({ orgId, projectId, status, limit, after }) {
            return [...milestones.values()]
                .filter((m) => m.orgId === orgId && m.projectId === projectId && (!status || m.status === status))
                .filter(afterCursor(after)).sort(byNewest).slice(0, limit).map(milestoneView);
        },
        // patch.dueDate: undefined leaves it alone, null clears it.
        async updateMilestone({ orgId, projectId, milestoneId, patch, event }) {
            const m = milestones.get(milestoneId);
            if (!m || m.orgId !== orgId || m.projectId !== projectId) return null;
            if (patch.title !== undefined) m.title = patch.title;
            if (patch.description !== undefined) m.description = patch.description;
            if (patch.dueDate !== undefined) m.dueDate = patch.dueDate;
            record(orgId, projectId, event);
            return milestoneView(m);
        },
        async setMilestoneStatus({ orgId, projectId, milestoneId, status, now, event }) {
            const m = milestones.get(milestoneId);
            if (!m || m.orgId !== orgId || m.projectId !== projectId) return null;
            m.status = status;
            m.closedAt = status === "closed" ? now : null;
            record(orgId, projectId, event);
            return milestoneView(m);
        },
        async deleteMilestone({ orgId, projectId, milestoneId, event }) {
            const m = milestones.get(milestoneId);
            if (!m || m.orgId !== orgId || m.projectId !== projectId) return false;
            for (const [id, t] of tasks) if (t.milestoneId === milestoneId) tasks.delete(id);
            milestones.delete(milestoneId);
            record(orgId, projectId, event);
            return true;
        },

        // ---- milestone tasks ----
        async countTasks(orgId, milestoneId) {
            return [...tasks.values()].filter((t) => t.orgId === orgId && t.milestoneId === milestoneId).length;
        },
        async listTasks(orgId, projectId, milestoneId) {
            const m = milestones.get(milestoneId);
            if (!m || m.orgId !== orgId || m.projectId !== projectId) return [];
            return [...tasks.values()].filter((t) => t.milestoneId === milestoneId).sort((a, b) => (a.createdAt - b.createdAt) || (a.id < b.id ? -1 : 1)).map(copy);
        },
        async createTask({ orgId, projectId, milestoneId, title, createdBy, event }) {
            const m = milestones.get(milestoneId);
            if (!m || m.orgId !== orgId || m.projectId !== projectId) return null;
            const t = { id: randomUUID(), orgId, milestoneId, title, done: false, doneAt: null, doneBy: null, createdBy, createdAt: new Date() };
            tasks.set(t.id, t);
            record(orgId, projectId, event);
            return copy(t);
        },
        async getTask(orgId, projectId, milestoneId, taskId) {
            const m = milestones.get(milestoneId);
            const t = tasks.get(taskId);
            return m && t && m.orgId === orgId && m.projectId === projectId && t.milestoneId === milestoneId ? copy(t) : null;
        },
        async updateTask({ orgId, projectId, milestoneId, taskId, patch, userId, now, event }) {
            const m = milestones.get(milestoneId);
            const t = tasks.get(taskId);
            if (!m || !t || m.orgId !== orgId || m.projectId !== projectId || t.milestoneId !== milestoneId) return null;
            if (patch.title !== undefined) t.title = patch.title;
            if (patch.done !== undefined) Object.assign(t, patch.done ? { done: true, doneAt: now, doneBy: userId } : { done: false, doneAt: null, doneBy: null });
            record(orgId, projectId, event);
            return copy(t);
        },
        async deleteTask({ orgId, projectId, milestoneId, taskId, event }) {
            const m = milestones.get(milestoneId);
            const t = tasks.get(taskId);
            if (!m || !t || m.orgId !== orgId || m.projectId !== projectId || t.milestoneId !== milestoneId) return false;
            tasks.delete(taskId);
            record(orgId, projectId, event);
            return true;
        },

        // ---- history ----
        // Newest first. `before` is an event id: returns events strictly older.
        async listEvents({ orgId, projectId, limit, before }) {
            return events
                .filter((e) => e.orgId === orgId && e.projectId === projectId && (!before || e.id < before))
                .sort((a, b) => b.id - a.id)
                .slice(0, limit)
                .map((e) => ({ ...e, payload: structuredClone(e.payload) }));
        },

        // ---- cleanup (PostgreSQL does this through ON DELETE CASCADE) ----
        async purgeUser(orgId, userId) {
            for (const [key, m] of teamMembers) if (m.orgId === orgId && m.userId === userId) teamMembers.delete(key);
            for (const [key, m] of projectMembers) if (m.orgId === orgId && m.userId === userId) projectMembers.delete(key);
        },
        async purgeOrg(orgId) {
            for (const [id, t] of teams) if (t.orgId === orgId) teams.delete(id);
            for (const [id, p] of projects) if (p.orgId === orgId) projects.delete(id);
            for (const map of [milestones, tasks]) for (const [id, row] of map) if (row.orgId === orgId) map.delete(id);
            for (const map of [teamMembers, projectMembers, projectTeams]) for (const [key, row] of map) if (row.orgId === orgId) map.delete(key);
            for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].orgId === orgId) events.splice(i, 1);
        }
    };
}
