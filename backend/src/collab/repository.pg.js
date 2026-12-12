import { getPool, withTransaction } from "../db/pool.js";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const duplicate = () => Object.assign(new Error("duplicate"), { code: "DUPLICATE" });

const team = (r) => r && {
    id: r.id, orgId: r.org_id, name: r.name, description: r.description, createdBy: r.created_by,
    createdAt: r.created_at, memberCount: r.member_count
};
const project = (r) => r && {
    id: r.id, orgId: r.org_id, key: r.key, name: r.name, description: r.description, status: r.status,
    createdBy: r.created_by, createdAt: r.created_at, archivedAt: r.archived_at
};
const milestone = (r) => r && {
    id: r.id, orgId: r.org_id, projectId: r.project_id, title: r.title, description: r.description, dueDate: r.due_date,
    status: r.status, createdBy: r.created_by, createdAt: r.created_at, closedAt: r.closed_at,
    taskTotal: r.task_total ?? 0, taskDone: r.task_done ?? 0
};
const task = (r) => r && {
    id: r.id, orgId: r.org_id, milestoneId: r.milestone_id, title: r.title, done: r.done, doneAt: r.done_at,
    doneBy: r.done_by, createdBy: r.created_by, createdAt: r.created_at
};
const bug = (r) => r && {
    id: r.id, orgId: r.org_id, projectId: r.project_id, projectKey: r.project_key, number: r.number, title: r.title,
    type: r.type, severity: r.severity, priority: r.priority, status: r.status, steps: r.steps, expected: r.expected,
    actual: r.actual, environment: r.environment, codeRef: r.code_ref, reporterId: r.reporter_id, reporterName: r.reporter_name,
    resolverId: r.resolver_id, resolverName: r.resolver_name, milestoneId: r.milestone_id, milestoneTitle: r.milestone_title,
    createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at
};
const comment = (r) => ({ id: r.id, orgId: r.org_id, bugId: r.bug_id, authorId: r.author_id, authorName: r.author_name, body: r.body, createdAt: r.created_at });
const request = (r) => r && {
    id: r.id, orgId: r.org_id, bugId: r.bug_id, requesterId: r.requester_id, requesterName: r.requester_name, message: r.message,
    status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at
};
const notification = (r) => ({
    id: r.id, userId: r.user_id, orgId: r.org_id, bugId: r.bug_id, commentId: r.comment_id, actorId: r.actor_id, actorName: r.actor_name,
    type: r.type, createdAt: r.created_at, readAt: r.read_at, projectId: r.project_id, bugNumber: r.bug_number, bugTitle: r.bug_title, projectKey: r.project_key
});
const access = (r) => r && { project: project(r), directRole: r.direct_role, teamRoles: r.team_roles ?? [] };
const teamMember = (r) => ({ teamId: r.team_id, orgId: r.org_id, userId: r.user_id, username: r.username, role: r.role, addedAt: r.added_at });
const projectMember = (r) => ({ projectId: r.project_id, orgId: r.org_id, userId: r.user_id, username: r.username, role: r.role, addedAt: r.added_at });
const eventRow = (r) => ({
    id: Number(r.id), orgId: r.org_id, projectId: r.project_id, actorId: r.actor_id, actorName: r.actor_name,
    type: r.type, payload: r.payload, createdAt: r.created_at
});

const TEAM_SELECT = `select t.*, (select count(*)::int from team_members tm where tm.team_id = t.id) as member_count from teams t`;

// A project row plus the caller's direct role and the roles of every assigned team they belong to ($1 is the user id).
const accessSelect = (userParam) => `
    select p.*,
           (select pm.role from project_members pm where pm.project_id = p.id and pm.user_id = ${userParam}) as direct_role,
           array(select pt.role from project_teams pt
                   join team_members tm on tm.team_id = pt.team_id
                  where pt.project_id = p.id and tm.user_id = ${userParam}) as team_roles
      from projects p`;

// due_date is cast to text so a calendar date stays "2026-03-14" and never passes through a JS Date and a time zone.
const MILESTONE_SELECT = `select m.id, m.org_id, m.project_id, m.title, m.description, m.due_date::text as due_date, m.status,
           m.created_by, m.created_at, m.closed_at,
           -- Linked bugs count as work, finished once resolved or closed.
           (select count(*)::int from milestone_tasks t where t.milestone_id = m.id)
             + (select count(*)::int from bugs b where b.milestone_id = m.id) as task_total,
           (select count(*)::int from milestone_tasks t where t.milestone_id = m.id and t.done)
             + (select count(*)::int from bugs b where b.milestone_id = m.id and b.status in ('resolved', 'closed')) as task_done
      from milestones m`;

const REQUEST_SELECT = `select r.*, u.username as requester_name from bug_assignment_requests r join users u on u.id = r.requester_id`;

const BUG_SELECT = `select b.*, p.key as project_key, ru.username as reporter_name, su.username as resolver_name, m.title as milestone_title
      from bugs b
      join projects p on p.id = b.project_id and p.org_id = b.org_id
      left join users ru on ru.id = b.reporter_id
      left join users su on su.id = b.resolver_id
      left join milestones m on m.id = b.milestone_id`;

// Editable bug columns. Anything not listed here can never be written through updateBug.
const BUG_COLUMNS = {
    title: "title", type: "type", severity: "severity", priority: "priority", steps: "steps", expected: "expected",
    actual: "actual", environment: "environment", codeRef: "code_ref", milestoneId: "milestone_id"
};

async function logEvent(c, orgId, projectId, event) {
    if (!event) return;
    await c.query(
        "insert into project_events (project_id, org_id, actor_id, type, payload) values ($1, $2, $3, $4, $5)",
        [projectId, orgId, event.actorId ?? null, event.type, JSON.stringify(event.payload ?? {})]
    );
}

// Translate the two constraint failures the service reasons about; rethrow the rest.
const mapDuplicate = (error) => { throw error?.code === UNIQUE_VIOLATION ? duplicate() : error; };

/** PostgreSQL implementation of the teams and projects repository contract. */
export function createPgCollabRepository(db = getPool()) {
    const q = (text, params) => db.query(text, params);
    const tx = (fn) => withTransaction(fn, db);

    return {
        // ---- teams ----
        countTeams: async (orgId) => (await q("select count(*)::int as n from teams where org_id = $1", [orgId])).rows[0].n,
        async createTeam({ orgId, name, description, createdBy }) {
            try {
                const { rows } = await q(
                    "insert into teams (org_id, name, description, created_by) values ($1, $2, $3, $4) returning id", [orgId, name, description, createdBy]);
                return team((await q(`${TEAM_SELECT} where t.id = $1`, [rows[0].id])).rows[0]);
            } catch (error) { return mapDuplicate(error); }
        },
        getTeam: async (orgId, teamId) => team((await q(`${TEAM_SELECT} where t.org_id = $1 and t.id = $2`, [orgId, teamId])).rows[0]),
        async listTeams({ orgId, limit, after }) {
            const { rows } = await q(
                `${TEAM_SELECT} where t.org_id = $1 and ($2::timestamptz is null or (t.created_at, t.id) < ($2, $3::uuid))
                  order by t.created_at desc, t.id desc limit $4`,
                [orgId, after?.createdAt ?? null, after?.id ?? null, limit]);
            return rows.map(team);
        },
        async updateTeam(orgId, teamId, patch) {
            try {
                const r = await q(
                    `update teams set name = coalesce($3, name), description = coalesce($4, description)
                      where org_id = $1 and id = $2 returning id`, [orgId, teamId, patch.name ?? null, patch.description ?? null]);
                return r.rowCount ? team((await q(`${TEAM_SELECT} where t.id = $1`, [teamId])).rows[0]) : null;
            } catch (error) { return mapDuplicate(error); }
        },
        // Records a history entry on every project the team was assigned to, then deletes it (cascades to assignments and roster).
        async deleteTeam({ orgId, teamId, actorId }) {
            return tx(async (c) => {
                const found = await c.query("select name from teams where org_id = $1 and id = $2 for update", [orgId, teamId]);
                if (!found.rowCount) return false;
                await c.query(
                    `insert into project_events (project_id, org_id, actor_id, type, payload)
                     select pt.project_id, pt.org_id, $3, 'team.unassigned',
                            jsonb_build_object('teamId', pt.team_id::text, 'teamName', $4::text, 'reason', 'team_deleted')
                       from project_teams pt where pt.team_id = $2::uuid and pt.org_id = $1::uuid`, [orgId, teamId, actorId ?? null, found.rows[0].name]);
                await c.query("delete from teams where org_id = $1 and id = $2", [orgId, teamId]);
                return true;
            });
        },
        async listTeamMembers(orgId, teamId) {
            const { rows } = await q(
                `select tm.*, u.username from team_members tm join users u on u.id = tm.user_id
                  where tm.org_id = $1 and tm.team_id = $2 order by tm.added_at, u.username`, [orgId, teamId]);
            return rows.map(teamMember);
        },
        async getTeamMember(orgId, teamId, userId) {
            const { rows } = await q(
                `select tm.*, u.username from team_members tm join users u on u.id = tm.user_id
                  where tm.org_id = $1 and tm.team_id = $2 and tm.user_id = $3`, [orgId, teamId, userId]);
            return rows[0] ? teamMember(rows[0]) : null;
        },
        async addTeamMember({ orgId, teamId, userId, role }) {
            try {
                const r = await q(
                    `insert into team_members (team_id, org_id, user_id, role) values ($1, $2, $3, $4)
                     on conflict do nothing`, [teamId, orgId, userId, role]);
                return r.rowCount ? "added" : "exists";
            } catch (error) {
                if (error?.code === FOREIGN_KEY_VIOLATION) return "missing"; // not an org member, or not this org's team
                throw error;
            }
        },
        async setTeamMemberRole(orgId, teamId, userId, role) {
            return (await q("update team_members set role = $4 where org_id = $1 and team_id = $2 and user_id = $3", [orgId, teamId, userId, role])).rowCount === 1;
        },
        async removeTeamMember(orgId, teamId, userId) {
            return (await q("delete from team_members where org_id = $1 and team_id = $2 and user_id = $3", [orgId, teamId, userId])).rowCount === 1;
        },

        // ---- projects ----
        countProjects: async (orgId) => (await q("select count(*)::int as n from projects where org_id = $1", [orgId])).rows[0].n,
        async createProject({ orgId, key, name, description, createdBy, event }) {
            try {
                return await tx(async (c) => {
                    const { rows } = await c.query(
                        "insert into projects (org_id, key, name, description, created_by) values ($1, $2, $3, $4, $5) returning *",
                        [orgId, key, name, description, createdBy]);
                    await c.query("insert into project_members (project_id, org_id, user_id, role) values ($1, $2, $3, 'lead')", [rows[0].id, orgId, createdBy]);
                    await logEvent(c, orgId, rows[0].id, event);
                    return project(rows[0]);
                });
            } catch (error) { return mapDuplicate(error); }
        },
        async getAccess(orgId, projectId, userId) {
            const { rows } = await q(`${accessSelect("$3")} where p.org_id = $1 and p.id = $2`, [orgId, projectId, userId]);
            return access(rows[0]);
        },
        async listProjects({ orgId, userId, all, status, limit, after }) {
            const { rows } = await q(
                `select * from (${accessSelect("$2")} where p.org_id = $1) x
                  where ($3::text is null or x.status = $3)
                    and ($4::timestamptz is null or (x.created_at, x.id) < ($4, $5::uuid))
                    and ($6 or x.direct_role is not null or cardinality(x.team_roles) > 0)
                  order by x.created_at desc, x.id desc limit $7`,
                [orgId, userId, status ?? null, after?.createdAt ?? null, after?.id ?? null, Boolean(all), limit]);
            return rows.map(access);
        },
        async updateProject({ orgId, projectId, patch, event }) {
            return tx(async (c) => {
                const { rows } = await c.query(
                    `update projects set name = coalesce($3, name), description = coalesce($4, description)
                      where org_id = $1 and id = $2 returning *`, [orgId, projectId, patch.name ?? null, patch.description ?? null]);
                if (!rows[0]) return null;
                await logEvent(c, orgId, projectId, event);
                return project(rows[0]);
            });
        },
        async setProjectStatus({ orgId, projectId, status, now, event }) {
            return tx(async (c) => {
                const { rows } = await c.query(
                    "update projects set status = $3, archived_at = $4 where org_id = $1 and id = $2 returning *",
                    [orgId, projectId, status, status === "archived" ? now : null]);
                if (!rows[0]) return null;
                await logEvent(c, orgId, projectId, event);
                return project(rows[0]);
            });
        },

        // ---- project members ----
        async listProjectMembers(orgId, projectId) {
            const { rows } = await q(
                `select pm.*, u.username from project_members pm join users u on u.id = pm.user_id
                  where pm.org_id = $1 and pm.project_id = $2 order by pm.added_at, u.username`, [orgId, projectId]);
            return rows.map(projectMember);
        },
        async getProjectMember(orgId, projectId, userId) {
            const { rows } = await q(
                `select pm.*, u.username from project_members pm join users u on u.id = pm.user_id
                  where pm.org_id = $1 and pm.project_id = $2 and pm.user_id = $3`, [orgId, projectId, userId]);
            return rows[0] ? projectMember(rows[0]) : null;
        },
        async addProjectMember({ orgId, projectId, userId, role, event }) {
            try {
                return await tx(async (c) => {
                    const r = await c.query(
                        `insert into project_members (project_id, org_id, user_id, role) values ($1, $2, $3, $4)
                         on conflict do nothing`, [projectId, orgId, userId, role]);
                    if (!r.rowCount) return "exists";
                    await logEvent(c, orgId, projectId, event);
                    return "added";
                });
            } catch (error) {
                if (error?.code === FOREIGN_KEY_VIOLATION) return "missing";
                throw error;
            }
        },
        async setProjectMemberRole({ orgId, projectId, userId, role, event }) {
            return tx(async (c) => {
                const r = await c.query("update project_members set role = $4 where org_id = $1 and project_id = $2 and user_id = $3", [orgId, projectId, userId, role]);
                if (r.rowCount) await logEvent(c, orgId, projectId, event);
                return r.rowCount === 1;
            });
        },
        async removeProjectMember({ orgId, projectId, userId, event }) {
            return tx(async (c) => {
                const r = await c.query("delete from project_members where org_id = $1 and project_id = $2 and user_id = $3", [orgId, projectId, userId]);
                if (r.rowCount) await logEvent(c, orgId, projectId, event);
                return r.rowCount === 1;
            });
        },

        // ---- team assignments ----
        async listProjectTeams(orgId, projectId) {
            const { rows } = await q(
                `select pt.*, t.name as team_name, (select count(*)::int from team_members tm where tm.team_id = t.id) as member_count
                   from project_teams pt join teams t on t.id = pt.team_id
                  where pt.org_id = $1 and pt.project_id = $2 order by pt.assigned_at, t.name`, [orgId, projectId]);
            return rows.map((r) => ({
                projectId: r.project_id, teamId: r.team_id, orgId: r.org_id, role: r.role, assignedAt: r.assigned_at,
                teamName: r.team_name, memberCount: r.member_count
            }));
        },
        async assignTeam({ orgId, projectId, teamId, role, event }) {
            try {
                return await tx(async (c) => {
                    const r = await c.query(
                        `insert into project_teams (project_id, team_id, org_id, role) values ($1, $2, $3, $4)
                         on conflict do nothing`, [projectId, teamId, orgId, role]);
                    if (!r.rowCount) return "exists";
                    await logEvent(c, orgId, projectId, event);
                    return "added";
                });
            } catch (error) {
                // The composite foreign key (team_id, org_id) rejects a team from another organization.
                if (error?.code === FOREIGN_KEY_VIOLATION) return "missing";
                throw error;
            }
        },
        async setTeamAssignmentRole({ orgId, projectId, teamId, role, event }) {
            return tx(async (c) => {
                const r = await c.query("update project_teams set role = $4 where org_id = $1 and project_id = $2 and team_id = $3", [orgId, projectId, teamId, role]);
                if (r.rowCount) await logEvent(c, orgId, projectId, event);
                return r.rowCount === 1;
            });
        },
        async unassignTeam({ orgId, projectId, teamId, event }) {
            return tx(async (c) => {
                const r = await c.query("delete from project_teams where org_id = $1 and project_id = $2 and team_id = $3", [orgId, projectId, teamId]);
                if (r.rowCount) await logEvent(c, orgId, projectId, event);
                return r.rowCount === 1;
            });
        },

        // ---- milestones ----
        countMilestones: async (orgId, projectId) =>
            (await q("select count(*)::int as n from milestones where org_id = $1 and project_id = $2", [orgId, projectId])).rows[0].n,
        async createMilestone({ orgId, projectId, title, description, dueDate, createdBy, event }) {
            return tx(async (c) => {
                const { rows } = await c.query(
                    "insert into milestones (org_id, project_id, title, description, due_date, created_by) values ($1, $2, $3, $4, $5, $6) returning id",
                    [orgId, projectId, title, description, dueDate ?? null, createdBy]);
                await logEvent(c, orgId, projectId, event && { ...event, payload: { ...event.payload, milestoneId: rows[0].id } });
                return milestone((await c.query(`${MILESTONE_SELECT} where m.id = $1`, [rows[0].id])).rows[0]);
            });
        },
        getMilestone: async (orgId, projectId, milestoneId) =>
            milestone((await q(`${MILESTONE_SELECT} where m.org_id = $1 and m.project_id = $2 and m.id = $3`, [orgId, projectId, milestoneId])).rows[0]) ?? null,
        async listMilestones({ orgId, projectId, status, limit, after }) {
            const { rows } = await q(
                `select * from (${MILESTONE_SELECT} where m.org_id = $1 and m.project_id = $2) m
                  where ($3::text is null or m.status = $3)
                    and ($4::timestamptz is null or (m.created_at, m.id) < ($4, $5::uuid))
                  order by m.created_at desc, m.id desc limit $6`,
                [orgId, projectId, status ?? null, after?.createdAt ?? null, after?.id ?? null, limit]);
            return rows.map(milestone);
        },
        // patch.dueDate: undefined leaves it alone, null clears it.
        async updateMilestone({ orgId, projectId, milestoneId, patch, event }) {
            return tx(async (c) => {
                const r = await c.query(
                    `update milestones set title = coalesce($4, title), description = coalesce($5, description),
                            due_date = case when $6::boolean then $7::date else due_date end
                      where org_id = $1 and project_id = $2 and id = $3 returning id`,
                    [orgId, projectId, milestoneId, patch.title ?? null, patch.description ?? null, patch.dueDate !== undefined, patch.dueDate ?? null]);
                if (!r.rowCount) return null;
                await logEvent(c, orgId, projectId, event);
                return milestone((await c.query(`${MILESTONE_SELECT} where m.id = $1`, [milestoneId])).rows[0]);
            });
        },
        async setMilestoneStatus({ orgId, projectId, milestoneId, status, now, event }) {
            return tx(async (c) => {
                const r = await c.query(
                    "update milestones set status = $4, closed_at = $5 where org_id = $1 and project_id = $2 and id = $3 returning id",
                    [orgId, projectId, milestoneId, status, status === "closed" ? now : null]);
                if (!r.rowCount) return null;
                await logEvent(c, orgId, projectId, event);
                return milestone((await c.query(`${MILESTONE_SELECT} where m.id = $1`, [milestoneId])).rows[0]);
            });
        },
        async deleteMilestone({ orgId, projectId, milestoneId, event }) {
            return tx(async (c) => {
                const r = await c.query("delete from milestones where org_id = $1 and project_id = $2 and id = $3", [orgId, projectId, milestoneId]);
                if (r.rowCount) await logEvent(c, orgId, projectId, event);
                return r.rowCount === 1;
            });
        },

        // ---- milestone tasks (always reached through their milestone, so project and org scoping hold) ----
        countTasks: async (orgId, milestoneId) =>
            (await q("select count(*)::int as n from milestone_tasks where org_id = $1 and milestone_id = $2", [orgId, milestoneId])).rows[0].n,
        async listTasks(orgId, projectId, milestoneId) {
            const { rows } = await q(
                `select t.* from milestone_tasks t join milestones m on m.id = t.milestone_id and m.org_id = t.org_id
                  where t.org_id = $1 and m.project_id = $2 and t.milestone_id = $3 order by t.created_at, t.id`, [orgId, projectId, milestoneId]);
            return rows.map(task);
        },
        async createTask({ orgId, projectId, milestoneId, title, createdBy, event }) {
            return tx(async (c) => {
                const { rows } = await c.query(
                    `insert into milestone_tasks (milestone_id, org_id, title, created_by)
                     select m.id, m.org_id, $4, $5 from milestones m where m.org_id = $1 and m.project_id = $2 and m.id = $3 returning *`,
                    [orgId, projectId, milestoneId, title, createdBy]);
                if (!rows[0]) return null;
                await logEvent(c, orgId, projectId, event);
                return task(rows[0]);
            });
        },
        async getTask(orgId, projectId, milestoneId, taskId) {
            const { rows } = await q(
                `select t.* from milestone_tasks t join milestones m on m.id = t.milestone_id and m.org_id = t.org_id
                  where t.org_id = $1 and m.project_id = $2 and t.milestone_id = $3 and t.id = $4`, [orgId, projectId, milestoneId, taskId]);
            return task(rows[0]) ?? null;
        },
        async updateTask({ orgId, projectId, milestoneId, taskId, patch, userId, now, event }) {
            return tx(async (c) => {
                const { rows } = await c.query(
                    `update milestone_tasks t set
                            title = coalesce($5, t.title),
                            done = coalesce($6::boolean, t.done),
                            done_at = case when $6::boolean is null then t.done_at when $6 then $7::timestamptz else null end,
                            done_by = case when $6::boolean is null then t.done_by when $6 then $8::uuid else null end
                      from milestones m
                     where t.org_id = $1 and m.id = t.milestone_id and m.org_id = t.org_id and m.project_id = $2
                       and t.milestone_id = $3 and t.id = $4 returning t.*`,
                    [orgId, projectId, milestoneId, taskId, patch.title ?? null, patch.done ?? null, now, userId]);
                if (!rows[0]) return null;
                await logEvent(c, orgId, projectId, event);
                return task(rows[0]);
            });
        },
        async deleteTask({ orgId, projectId, milestoneId, taskId, event }) {
            return tx(async (c) => {
                const r = await c.query(
                    `delete from milestone_tasks t using milestones m
                      where t.org_id = $1 and m.id = t.milestone_id and m.org_id = t.org_id and m.project_id = $2
                        and t.milestone_id = $3 and t.id = $4`, [orgId, projectId, milestoneId, taskId]);
                if (r.rowCount) await logEvent(c, orgId, projectId, event);
                return r.rowCount === 1;
            });
        },

        // ---- bugs ----
        countBugs: async (orgId, projectId) =>
            (await q("select count(*)::int as n from bugs where org_id = $1 and project_id = $2", [orgId, projectId])).rows[0].n,
        async createBug({ orgId, projectId, fields, reporterId, event }) {
            return tx(async (c) => {
                // The UPDATE locks the project row, so concurrent reports take turns and numbers are gap-free.
                const seq = await c.query("update projects set bug_seq = bug_seq + 1 where org_id = $1 and id = $2 returning bug_seq", [orgId, projectId]);
                if (!seq.rowCount) return null;
                const { rows } = await c.query(
                    `insert into bugs (project_id, org_id, number, title, type, severity, priority, steps, expected, actual, environment, code_ref, reporter_id, milestone_id)
                     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
                    [projectId, orgId, seq.rows[0].bug_seq, fields.title, fields.type, fields.severity, fields.priority, fields.steps,
                        fields.expected, fields.actual, fields.environment, fields.codeRef, reporterId, fields.milestoneId ?? null]);
                await logEvent(c, orgId, projectId, event && { ...event, payload: { ...event.payload, bugId: rows[0].id, bugNumber: seq.rows[0].bug_seq } });
                return bug((await c.query(`${BUG_SELECT} where b.id = $1`, [rows[0].id])).rows[0]);
            });
        },
        getBug: async (orgId, projectId, bugId) =>
            bug((await q(`${BUG_SELECT} where b.org_id = $1 and b.project_id = $2 and b.id = $3`, [orgId, projectId, bugId])).rows[0]) ?? null,
        async listBugs({ orgId, projectId, filters = {}, limit, after }) {
            const { rows } = await q(
                `${BUG_SELECT}
                  where b.org_id = $1 and b.project_id = $2
                    and ($3::text[] is null or b.status = any($3))
                    and ($4::text is null or b.severity = $4)
                    and ($5::text is null or b.type = $5)
                    and ($6::uuid is null or b.resolver_id = $6)
                    and ($7::uuid is null or b.reporter_id = $7)
                    and ($8::uuid is null or b.milestone_id = $8)
                    and ($9::timestamptz is null or (b.created_at, b.id) < ($9, $10::uuid))
                  order by b.created_at desc, b.id desc limit $11`,
                [orgId, projectId, filters.statuses ?? null, filters.severity ?? null, filters.type ?? null, filters.resolverId ?? null,
                    filters.reporterId ?? null, filters.milestoneId ?? null, after?.createdAt ?? null, after?.id ?? null, limit]);
            return rows.map(bug);
        },
        // patch.milestoneId: undefined leaves it alone, null unlinks.
        async updateBug({ orgId, projectId, bugId, patch, event }) {
            const sets = [];
            const params = [orgId, projectId, bugId];
            for (const [key, value] of Object.entries(patch)) {
                if (value === undefined || !BUG_COLUMNS[key]) continue;
                params.push(value);
                sets.push(`${BUG_COLUMNS[key]} = $${params.length}`);
            }
            try {
                return await tx(async (c) => {
                    const r = await c.query(
                        `update bugs set ${[...sets, "updated_at = now()"].join(", ")} where org_id = $1 and project_id = $2 and id = $3 returning id`, params);
                    if (!r.rowCount) return null;
                    await logEvent(c, orgId, projectId, event);
                    return bug((await c.query(`${BUG_SELECT} where b.id = $1`, [bugId])).rows[0]);
                });
            } catch (error) {
                if (error?.code === FOREIGN_KEY_VIOLATION) return "bad_milestone"; // a milestone of another project
                throw error;
            }
        },
        async setBugStatus({ orgId, projectId, bugId, status, now, event }) {
            return tx(async (c) => {
                const r = await c.query(
                    "update bugs set status = $4, closed_at = $5, updated_at = $6 where org_id = $1 and project_id = $2 and id = $3 returning id",
                    [orgId, projectId, bugId, status, status === "closed" ? now : null, now]);
                if (!r.rowCount) return null;
                await logEvent(c, orgId, projectId, event);
                return bug((await c.query(`${BUG_SELECT} where b.id = $1`, [bugId])).rows[0]);
            });
        },
        async setResolver({ orgId, projectId, bugId, resolverId, event }) {
            return tx(async (c) => {
                const r = await c.query(
                    "update bugs set resolver_id = $4, updated_at = now() where org_id = $1 and project_id = $2 and id = $3 returning id",
                    [orgId, projectId, bugId, resolverId]);
                if (!r.rowCount) return null;
                await logEvent(c, orgId, projectId, event);
                return bug((await c.query(`${BUG_SELECT} where b.id = $1`, [bugId])).rows[0]);
            });
        },

        // ---- bug comments ----
        countComments: async (orgId, bugId) =>
            (await q("select count(*)::int as n from bug_comments where org_id = $1 and bug_id = $2", [orgId, bugId])).rows[0].n,
        async addComment({ orgId, projectId, bugId, authorId, body, notifications: toNotify = [], event }) {
            return tx(async (c) => {
                const { rows } = await c.query(
                    `insert into bug_comments (bug_id, org_id, author_id, body)
                     select b.id, b.org_id, $4, $5 from bugs b where b.org_id = $1 and b.project_id = $2 and b.id = $3 returning *`,
                    [orgId, projectId, bugId, authorId, body]);
                if (!rows[0]) return null;
                for (const n of toNotify) {
                    await c.query(
                        "insert into notifications (user_id, org_id, bug_id, comment_id, actor_id, type) values ($1, $2, $3, $4, $5, $6)",
                        [n.userId, orgId, bugId, rows[0].id, authorId, n.type]);
                }
                await logEvent(c, orgId, projectId, event && { ...event, payload: { ...event.payload, commentId: rows[0].id } });
                const author = await c.query("select username from users where id = $1", [authorId]);
                return comment({ ...rows[0], author_name: author.rows[0]?.username });
            });
        },
        // Oldest first. `after` is the (createdAt, id) of the last row of the previous page.
        async listComments({ orgId, projectId, bugId, limit, after }) {
            const { rows } = await q(
                `select c.*, u.username as author_name from bug_comments c
                   join bugs b on b.id = c.bug_id and b.org_id = c.org_id
                   left join users u on u.id = c.author_id
                  where c.org_id = $1 and b.project_id = $2 and c.bug_id = $3
                    and ($4::timestamptz is null or (c.created_at, c.id) > ($4, $5::uuid))
                  order by c.created_at, c.id limit $6`,
                [orgId, projectId, bugId, after?.createdAt ?? null, after?.id ?? null, limit]);
            return rows.map(comment);
        },

        // ---- assignment requests ----
        async createRequest({ orgId, projectId, bugId, requesterId, message, event }) {
            return tx(async (c) => {
                const exists = await c.query("select 1 from bugs where org_id = $1 and project_id = $2 and id = $3", [orgId, projectId, bugId]);
                if (!exists.rowCount) return null;
                const { rows } = await c.query(
                    `insert into bug_assignment_requests (bug_id, org_id, requester_id, message) values ($1, $2, $3, $4)
                     on conflict (bug_id, requester_id) where status = 'pending' do nothing returning id`, [bugId, orgId, requesterId, message]);
                if (!rows[0]) return "exists";
                await logEvent(c, orgId, projectId, event);
                return request((await c.query(REQUEST_SELECT + " where r.id = $1", [rows[0].id])).rows[0]);
            });
        },
        async listRequests(orgId, projectId, bugId) {
            const { rows } = await q(
                `${REQUEST_SELECT} join bugs b on b.id = r.bug_id and b.org_id = r.org_id
                  where r.org_id = $1 and b.project_id = $2 and r.bug_id = $3 order by r.created_at desc, r.id desc`, [orgId, projectId, bugId]);
            return rows.map(request);
        },
        async getRequest(orgId, projectId, bugId, requestId) {
            const { rows } = await q(
                `${REQUEST_SELECT} join bugs b on b.id = r.bug_id and b.org_id = r.org_id
                  where r.org_id = $1 and b.project_id = $2 and r.bug_id = $3 and r.id = $4`, [orgId, projectId, bugId, requestId]);
            return request(rows[0]) ?? null;
        },
        // Atomic: decides a still-pending request and, when approved, makes the requester the resolver.
        // The conditional UPDATE means two administrators deciding at once cannot both win.
        async decideRequest({ orgId, projectId, bugId, requestId, decision, decidedBy, now, event, notification: note }) {
            return tx(async (c) => {
                const { rows } = await c.query(
                    `update bug_assignment_requests r set status = $5, decided_by = $6, decided_at = $7
                       from bugs b
                      where r.id = $4 and r.bug_id = $3 and r.org_id = $1 and b.id = r.bug_id and b.org_id = r.org_id
                        and b.project_id = $2 and r.status = 'pending' returning r.id, r.requester_id`,
                    [orgId, projectId, bugId, requestId, decision, decidedBy, now]);
                if (!rows[0]) return null;
                if (decision === "approved") {
                    await c.query("update bugs set resolver_id = $2, updated_at = $3 where id = $1", [bugId, rows[0].requester_id, now]);
                }
                if (note) {
                    await c.query("insert into notifications (user_id, org_id, bug_id, actor_id, type) values ($1, $2, $3, $4, $5)",
                        [note.userId, orgId, bugId, note.actorId ?? null, note.type]);
                }
                await logEvent(c, orgId, projectId, event);
                return request((await c.query(REQUEST_SELECT + " where r.id = $1", [requestId])).rows[0]);
            });
        },

        // ---- who can see a project ----
        // User ids holding a direct or team grant. Organization owners and admins are added by the service.
        async listProjectGrants(orgId, projectId) {
            const { rows } = await q(
                `select user_id from project_members where org_id = $1 and project_id = $2
                 union
                 select tm.user_id from project_teams pt join team_members tm on tm.team_id = pt.team_id and tm.org_id = pt.org_id
                  where pt.org_id = $1 and pt.project_id = $2`, [orgId, projectId]);
            return rows.map((r) => r.user_id);
        },

        // ---- notifications ----
        async listNotifications({ userId, unreadOnly, limit, after }) {
            const { rows } = await q(
                `select n.*, b.project_id, b.number as bug_number, b.title as bug_title, p.key as project_key, u.username as actor_name
                   from notifications n
                   join bugs b on b.id = n.bug_id and b.org_id = n.org_id
                   join projects p on p.id = b.project_id
                   left join users u on u.id = n.actor_id
                  where n.user_id = $1 and ($2::boolean = false or n.read_at is null)
                    and ($3::timestamptz is null or (n.created_at, n.id) < ($3, $4::uuid))
                  order by n.created_at desc, n.id desc limit $5`,
                [userId, Boolean(unreadOnly), after?.createdAt ?? null, after?.id ?? null, limit]);
            return rows.map(notification);
        },
        countUnread: async (userId) =>
            (await q("select count(*)::int as n from notifications where user_id = $1 and read_at is null", [userId])).rows[0].n,
        // ids: array to mark those, or null for all. Only the caller's own rows are ever touched.
        async markRead({ userId, ids, now }) {
            return (await q("update notifications set read_at = $3 where user_id = $1 and read_at is null and ($2::uuid[] is null or id = any($2))",
                [userId, ids ?? null, now])).rowCount;
        },

        // ---- history ----
        async listEvents({ orgId, projectId, limit, before, bugId, prefixes, actorId, since, until }) {
            const { rows } = await q(
                `select e.*, u.username as actor_name from project_events e left join users u on u.id = e.actor_id
                  where e.org_id = $1 and e.project_id = $2 and ($3::bigint is null or e.id < $3)
                    and ($5::text is null or e.payload->>'bugId' = $5)
                    and ($6::text[] is null or exists (select 1 from unnest($6::text[]) p where left(e.type, length(p)) = p))
                    and ($7::text is null or e.actor_id::text = $7)
                    and ($8::timestamptz is null or e.created_at >= $8)
                    and ($9::timestamptz is null or e.created_at < $9)
                  order by e.id desc limit $4`,
                [orgId, projectId, before ?? null, limit, bugId ?? null, prefixes ?? null, actorId ?? null, since ?? null, until ?? null]);
            return rows.map(eventRow);
        },

        // Foreign keys with ON DELETE CASCADE already do this; kept so the service can call both repositories alike.
        // Memberships cascade by foreign key; these rows reference users, not memberships, so they are cleaned here.
        async purgeUser(orgId, userId) {
            await tx(async (c) => {
                await c.query("update bugs set resolver_id = null where org_id = $1 and resolver_id = $2", [orgId, userId]);
                await c.query("delete from bug_assignment_requests where org_id = $1 and requester_id = $2 and status = 'pending'", [orgId, userId]);
                await c.query("delete from notifications where org_id = $1 and user_id = $2", [orgId, userId]);
            });
        },
        async purgeOrg() {}
    };
}
