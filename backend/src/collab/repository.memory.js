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
    const bugs = new Map();
    const comments = new Map();
    const requests = new Map();
    const notifications = [];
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
    const bugView = (b) => ({
        ...b,
        projectKey: projects.get(b.projectId)?.key,
        milestoneTitle: b.milestoneId ? milestones.get(b.milestoneId)?.title ?? null : null
    });
    const bugOk = (orgId, projectId, bugId) => {
        const b = bugs.get(bugId);
        return b && b.orgId === orgId && b.projectId === projectId ? b : null;
    };
    const notify = (orgId, bugId, commentId, event, n) => {
        if (!n) return;
        notifications.push({
            id: randomUUID(), userId: n.userId, orgId, bugId, commentId: commentId ?? null,
            actorId: n.actorId ?? null, actorName: n.actorName ?? null, type: n.type, createdAt: new Date(), readAt: null
        });
    };

    const teamView = (t) => ({ ...t, memberCount: [...teamMembers.values()].filter((m) => m.teamId === t.id).length });
    const projectView = (p) => ({ ...p });
    const milestoneView = (m) => {
        const mine = [...tasks.values()].filter((t) => t.milestoneId === m.id);
        const linked = [...bugs.values()].filter((b) => b.milestoneId === m.id);
        // Linked bugs count as work: finished once resolved or closed.
        return {
            ...m,
            taskTotal: mine.length + linked.length,
            taskDone: mine.filter((t) => t.done).length + linked.filter((b) => b.status === "resolved" || b.status === "closed").length
        };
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
            for (const b of bugs.values()) if (b.milestoneId === milestoneId) b.milestoneId = null; // unlinked, not deleted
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

        // ---- bugs ----
        async countBugs(orgId, projectId) {
            return [...bugs.values()].filter((b) => b.orgId === orgId && b.projectId === projectId).length;
        },
        async createBug({ orgId, projectId, fields, reporterId, reporterName, event }) {
            const p = projects.get(projectId);
            if (!p || p.orgId !== orgId) return null;
            p.bugSeq = (p.bugSeq ?? 0) + 1;
            const now = new Date();
            const b = {
                id: randomUUID(), orgId, projectId, number: p.bugSeq, status: "open", resolverId: null, resolverName: null,
                reporterId, reporterName, createdAt: now, updatedAt: now, closedAt: null, milestoneId: null, ...fields
            };
            bugs.set(b.id, b);
            record(orgId, projectId, event && { ...event, payload: { ...event.payload, bugId: b.id, bugNumber: b.number } });
            return bugView(b);
        },
        async getBug(orgId, projectId, bugId) {
            const b = bugOk(orgId, projectId, bugId);
            return b ? bugView(b) : null;
        },
        async listBugs({ orgId, projectId, filters = {}, limit, after }) {
            return [...bugs.values()]
                .filter((b) => b.orgId === orgId && b.projectId === projectId)
                .filter((b) => !filters.statuses || filters.statuses.includes(b.status))
                .filter((b) => !filters.severity || b.severity === filters.severity)
                .filter((b) => !filters.type || b.type === filters.type)
                .filter((b) => !filters.resolverId || b.resolverId === filters.resolverId)
                .filter((b) => !filters.reporterId || b.reporterId === filters.reporterId)
                .filter((b) => !filters.milestoneId || b.milestoneId === filters.milestoneId)
                .filter(afterCursor(after)).sort(byNewest).slice(0, limit).map(bugView);
        },
        // patch.milestoneId: undefined leaves it alone, null unlinks.
        async updateBug({ orgId, projectId, bugId, patch, event }) {
            const b = bugOk(orgId, projectId, bugId);
            if (!b) return null;
            if (patch.milestoneId) {
                const m = milestones.get(patch.milestoneId);
                if (!m || m.orgId !== orgId || m.projectId !== projectId) return "bad_milestone";
            }
            for (const [k, v] of Object.entries(patch)) if (v !== undefined) b[k] = v;
            b.updatedAt = new Date();
            record(orgId, projectId, event);
            return bugView(b);
        },
        async setBugStatus({ orgId, projectId, bugId, status, now, event }) {
            const b = bugOk(orgId, projectId, bugId);
            if (!b) return null;
            b.status = status;
            b.closedAt = status === "closed" ? now : null;
            b.updatedAt = now;
            record(orgId, projectId, event);
            return bugView(b);
        },
        async setResolver({ orgId, projectId, bugId, resolverId, resolverName, event }) {
            const b = bugOk(orgId, projectId, bugId);
            if (!b) return null;
            b.resolverId = resolverId;
            b.resolverName = resolverId ? resolverName : null;
            b.updatedAt = new Date();
            record(orgId, projectId, event);
            return bugView(b);
        },

        // ---- bug comments ----
        async countComments(orgId, bugId) {
            return [...comments.values()].filter((c) => c.orgId === orgId && c.bugId === bugId).length;
        },
        async addComment({ orgId, projectId, bugId, authorId, authorName, body, notifications: toNotify = [], event }) {
            if (!bugOk(orgId, projectId, bugId)) return null;
            const c = { id: randomUUID(), orgId, bugId, authorId, authorName, body, createdAt: new Date() };
            comments.set(c.id, c);
            for (const n of toNotify) notify(orgId, bugId, c.id, event, { ...n, actorId: authorId, actorName: authorName });
            record(orgId, projectId, event && { ...event, payload: { ...event.payload, commentId: c.id } });
            return copy(c);
        },
        // Oldest first. `after` is the (createdAt, id) of the last row of the previous page.
        async listComments({ orgId, projectId, bugId, limit, after }) {
            if (!bugOk(orgId, projectId, bugId)) return [];
            return [...comments.values()]
                .filter((c) => c.orgId === orgId && c.bugId === bugId)
                .sort((a, b) => (a.createdAt - b.createdAt) || (a.id < b.id ? -1 : 1))
                .filter((c) => !after || c.createdAt > after.createdAt || (c.createdAt.getTime() === after.createdAt.getTime() && c.id > after.id))
                .slice(0, limit).map(copy);
        },

        // ---- assignment requests ----
        async createRequest({ orgId, projectId, bugId, requesterId, requesterName, message, event }) {
            if (!bugOk(orgId, projectId, bugId)) return null;
            for (const r of requests.values()) if (r.bugId === bugId && r.requesterId === requesterId && r.status === "pending") return "exists";
            const r = {
                id: randomUUID(), orgId, bugId, requesterId, requesterName, message, status: "pending",
                decidedBy: null, decidedAt: null, createdAt: new Date()
            };
            requests.set(r.id, r);
            record(orgId, projectId, event);
            return copy(r);
        },
        async listRequests(orgId, projectId, bugId) {
            if (!bugOk(orgId, projectId, bugId)) return [];
            return [...requests.values()].filter((r) => r.orgId === orgId && r.bugId === bugId)
                .sort((a, b) => (b.createdAt - a.createdAt) || (a.id < b.id ? 1 : -1)).map(copy);
        },
        async getRequest(orgId, projectId, bugId, requestId) {
            const r = requests.get(requestId);
            return r && r.orgId === orgId && r.bugId === bugId && bugOk(orgId, projectId, bugId) ? copy(r) : null;
        },
        // Atomic: decides a still-pending request and, when approved, makes the requester the resolver.
        // Returns the request, or null when it is missing or was already decided.
        async decideRequest({ orgId, projectId, bugId, requestId, decision, decidedBy, now, event, notification }) {
            const b = bugOk(orgId, projectId, bugId);
            const r = requests.get(requestId);
            if (!b || !r || r.orgId !== orgId || r.bugId !== bugId || r.status !== "pending") return null;
            r.status = decision;
            r.decidedBy = decidedBy;
            r.decidedAt = now;
            if (decision === "approved") {
                b.resolverId = r.requesterId;
                b.resolverName = r.requesterName;
                b.updatedAt = now;
            }
            notify(orgId, bugId, null, event, notification);
            record(orgId, projectId, event);
            return copy(r);
        },

        // ---- who can see a project ----
        // User ids holding a direct or team grant. Organization owners and admins are added by the service.
        async listProjectGrants(orgId, projectId) {
            const ids = new Set();
            for (const m of projectMembers.values()) if (m.orgId === orgId && m.projectId === projectId) ids.add(m.userId);
            for (const pt of projectTeams.values()) {
                if (pt.orgId !== orgId || pt.projectId !== projectId) continue;
                for (const tm of teamMembers.values()) if (tm.teamId === pt.teamId) ids.add(tm.userId);
            }
            return [...ids];
        },

        // ---- notifications ----
        async listNotifications({ userId, unreadOnly, limit, after }) {
            return notifications
                .filter((n) => n.userId === userId && (!unreadOnly || !n.readAt))
                .filter(afterCursor(after)).sort(byNewest).slice(0, limit)
                .map((n) => {
                    const b = bugs.get(n.bugId);
                    return { ...n, projectId: b?.projectId, bugNumber: b?.number, bugTitle: b?.title, projectKey: b && projects.get(b.projectId)?.key };
                });
        },
        async countUnread(userId) { return notifications.filter((n) => n.userId === userId && !n.readAt).length; },
        // ids: array to mark those, or null for all. Only the caller's own rows are ever touched.
        async markRead({ userId, ids, now }) {
            let changed = 0;
            for (const n of notifications) {
                if (n.userId === userId && !n.readAt && (!ids || ids.includes(n.id))) { n.readAt = now; changed += 1; }
            }
            return changed;
        },

        // ---- history ----
        // Newest first. `before` is an event id: returns events strictly older.
        async listEvents({ orgId, projectId, limit, before, bugId, prefixes, actorId, since, until }) {
            return events
                .filter((e) => e.orgId === orgId && e.projectId === projectId && (!before || e.id < before) && (!bugId || e.payload.bugId === bugId))
                .filter((e) => !prefixes || prefixes.some((p) => e.type.startsWith(p)))
                .filter((e) => !actorId || e.actorId === actorId)
                .filter((e) => (!since || new Date(e.createdAt) >= new Date(since)) && (!until || new Date(e.createdAt) < new Date(until)))
                .sort((a, b) => b.id - a.id)
                .slice(0, limit)
                .map((e) => ({ ...e, payload: structuredClone(e.payload) }));
        },

        // ---- cleanup (PostgreSQL does this through ON DELETE CASCADE) ----
        async purgeUser(orgId, userId) {
            for (const [key, m] of teamMembers) if (m.orgId === orgId && m.userId === userId) teamMembers.delete(key);
            for (const [key, m] of projectMembers) if (m.orgId === orgId && m.userId === userId) projectMembers.delete(key);
            // A person who leaves the organization stops being a resolver and loses their open requests and notifications.
            for (const b of bugs.values()) if (b.orgId === orgId && b.resolverId === userId) { b.resolverId = null; b.resolverName = null; }
            for (const [id, r] of requests) if (r.orgId === orgId && r.requesterId === userId && r.status === "pending") requests.delete(id);
            for (let i = notifications.length - 1; i >= 0; i -= 1) if (notifications[i].orgId === orgId && notifications[i].userId === userId) notifications.splice(i, 1);
        },
        async purgeOrg(orgId) {
            for (const [id, t] of teams) if (t.orgId === orgId) teams.delete(id);
            for (const [id, p] of projects) if (p.orgId === orgId) projects.delete(id);
            for (const map of [milestones, tasks, bugs, comments, requests]) for (const [id, row] of map) if (row.orgId === orgId) map.delete(id);
            for (let i = notifications.length - 1; i >= 0; i -= 1) if (notifications[i].orgId === orgId) notifications.splice(i, 1);
            for (const map of [teamMembers, projectMembers, projectTeams]) for (const [key, row] of map) if (row.orgId === orgId) map.delete(key);
            for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].orgId === orgId) events.splice(i, 1);
        }
    };
}
