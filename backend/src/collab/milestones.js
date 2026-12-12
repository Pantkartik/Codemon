import { MILESTONE_LIMIT_PER_PROJECT, TASK_LIMIT_PER_MILESTONE } from "../config.js";
import { badRequest, conflict, notFound } from "../orgs/errors.js";
import { decodeCursor, pageSize, paginate } from "./cursor.js";
import { clean, cleanText, parseDate } from "./text.js";

const missing = () => notFound("Milestone not found.");
const missingTask = () => notFound("Task not found.");

/**
 * Progress is computed, never stored. Today the work behind a milestone is its task
 * checklist; the bug tracker adds linked bugs to the same two counters.
 * A milestone with no work has 0%, not 100%: "nothing to do" is not "done".
 */
export function progressOf({ taskTotal, taskDone }) {
    const total = taskTotal;
    const done = taskDone;
    return { total, done, percent: total === 0 ? 0 : Math.floor((done * 100) / total) };
}

const today = (now) => now().toISOString().slice(0, 10);

/**
 * Milestone use-cases, built on the project helpers of the collab service so authorization is
 * decided in one place: loadProject (404 without access), allow (named permission), writable
 * (archived projects are read-only). Every repository call is scoped by (org, project, milestone).
 */
export function createMilestoneUseCases({ repo, loadProject, allow, writable, actorOf, now, limits = {} }) {
    const milestoneCap = limits.milestones ?? MILESTONE_LIMIT_PER_PROJECT;
    const taskCap = limits.tasks ?? TASK_LIMIT_PER_MILESTONE;

    const view = (m) => ({
        id: m.id, title: m.title, description: m.description, dueDate: m.dueDate, status: m.status,
        overdue: m.status === "open" && Boolean(m.dueDate) && m.dueDate < today(now),
        progress: progressOf(m), createdAt: m.createdAt, closedAt: m.closedAt
    });
    const taskView = (t) => ({ id: t.id, title: t.title, done: t.done, doneAt: t.doneAt, createdAt: t.createdAt });

    async function loadMilestone(user, orgId, projectId, milestoneId) {
        const ctx = await loadProject(user, orgId, projectId);
        const milestone = await repo.getMilestone(orgId, projectId, milestoneId);
        if (!milestone) throw missing();
        return { ctx, milestone };
    }
    const title = (value) => {
        const text = clean(value);
        if (text.length < 3 || text.length > 80) throw badRequest("Milestone title must be 3-80 characters.");
        return text;
    };
    const event = (user, type, milestone, extra = {}) => ({
        ...actorOf(user), type, payload: { milestoneId: milestone.id, milestoneTitle: milestone.title, ...extra }
    });

    return {
        async createMilestone(user, orgId, projectId, input = {}) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "milestone:manage");
            writable(ctx);
            const fields = {
                title: title(input.title),
                description: cleanText(input.description, 2000, "Description"),
                dueDate: parseDate(input.dueDate ?? null, "Due date")
            };
            if ((await repo.countMilestones(orgId, projectId)) >= milestoneCap) {
                throw conflict(`A project can have at most ${milestoneCap} milestones.`, "milestone_limit");
            }
            const created = await repo.createMilestone({
                orgId, projectId, ...fields, createdBy: user.userId,
                event: { ...actorOf(user), type: "milestone.created", payload: { milestoneTitle: fields.title, dueDate: fields.dueDate } }
            });
            // The id is only known now; the history entry carries the title, which is what the timeline shows.
            return view(created);
        },

        async listMilestones(user, orgId, projectId, { status, limit, cursor } = {}) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:view");
            if (status !== undefined && status !== "all" && status !== "open" && status !== "closed") {
                throw badRequest("status must be open, closed or all.");
            }
            const size = pageSize(limit);
            const rows = await repo.listMilestones({
                orgId, projectId, status: !status || status === "all" ? null : status, limit: size + 1, after: decodeCursor(cursor)
            });
            const { page, nextCursor } = paginate(rows, size);
            return { items: page.map(view), nextCursor };
        },

        async getMilestone(user, orgId, projectId, milestoneId) {
            const { ctx, milestone } = await loadMilestone(user, orgId, projectId, milestoneId);
            allow(ctx, "project:view");
            return view(milestone);
        },

        async updateMilestone(user, orgId, projectId, milestoneId, input = {}) {
            const { ctx, milestone } = await loadMilestone(user, orgId, projectId, milestoneId);
            allow(ctx, "milestone:manage");
            writable(ctx);
            const patch = {};
            if (input.title !== undefined) patch.title = title(input.title);
            if (input.description !== undefined) patch.description = cleanText(input.description, 2000, "Description");
            if (input.dueDate !== undefined) patch.dueDate = parseDate(input.dueDate, "Due date");
            const changed = Object.keys(patch).filter((k) => patch[k] !== milestone[k]);
            if (!changed.length) return view(milestone);
            const updated = await repo.updateMilestone({
                orgId, projectId, milestoneId, patch,
                event: event(user, "milestone.updated", { id: milestoneId, title: patch.title ?? milestone.title }, { changed })
            });
            return view(updated);
        },

        async closeMilestone(user, orgId, projectId, milestoneId) {
            return setStatus(user, orgId, projectId, milestoneId, "closed", "milestone.closed");
        },
        async reopenMilestone(user, orgId, projectId, milestoneId) {
            return setStatus(user, orgId, projectId, milestoneId, "open", "milestone.reopened");
        },

        async deleteMilestone(user, orgId, projectId, milestoneId) {
            const { ctx, milestone } = await loadMilestone(user, orgId, projectId, milestoneId);
            allow(ctx, "milestone:manage");
            writable(ctx);
            await repo.deleteMilestone({ orgId, projectId, milestoneId, event: event(user, "milestone.deleted", milestone) });
        },

        // ---- checklist ----
        async listTasks(user, orgId, projectId, milestoneId) {
            const { ctx } = await loadMilestone(user, orgId, projectId, milestoneId);
            allow(ctx, "project:view");
            return (await repo.listTasks(orgId, projectId, milestoneId)).map(taskView);
        },

        async addTask(user, orgId, projectId, milestoneId, input = {}) {
            const { ctx, milestone } = await loadOpenMilestone(user, orgId, projectId, milestoneId);
            allow(ctx, "milestone:contribute");
            const text = taskTitle(input.title);
            if ((await repo.countTasks(orgId, milestoneId)) >= taskCap) throw conflict(`A milestone can have at most ${taskCap} tasks.`, "task_limit");
            const created = await repo.createTask({
                orgId, projectId, milestoneId, title: text, createdBy: user.userId,
                event: event(user, "task.added", milestone, { taskTitle: text })
            });
            if (!created) throw missing();
            return taskView(created);
        },

        async updateTask(user, orgId, projectId, milestoneId, taskId, input = {}) {
            const { ctx, milestone } = await loadOpenMilestone(user, orgId, projectId, milestoneId);
            allow(ctx, "milestone:contribute");
            const existing = await repo.getTask(orgId, projectId, milestoneId, taskId);
            if (!existing) throw missingTask();
            const patch = {};
            if (input.title !== undefined) patch.title = taskTitle(input.title);
            if (input.done !== undefined) {
                if (typeof input.done !== "boolean") throw badRequest("done must be true or false.");
                patch.done = input.done;
            }
            const renamed = patch.title !== undefined && patch.title !== existing.title;
            const toggled = patch.done !== undefined && patch.done !== existing.done;
            if (!renamed && !toggled) return taskView(existing);
            let type = "task.renamed";
            if (toggled) type = patch.done ? "task.completed" : "task.reopened";
            const updated = await repo.updateTask({
                orgId, projectId, milestoneId, taskId, patch, userId: user.userId, now: now(),
                event: event(user, type, milestone, { taskTitle: patch.title ?? existing.title })
            });
            if (!updated) throw missingTask();
            return taskView(updated);
        },

        async deleteTask(user, orgId, projectId, milestoneId, taskId) {
            const { ctx, milestone } = await loadOpenMilestone(user, orgId, projectId, milestoneId);
            allow(ctx, "milestone:contribute");
            const existing = await repo.getTask(orgId, projectId, milestoneId, taskId);
            if (!existing) throw missingTask();
            await repo.deleteTask({ orgId, projectId, milestoneId, taskId, event: event(user, "task.removed", milestone, { taskTitle: existing.title }) });
        }
    };

    async function setStatus(user, orgId, projectId, milestoneId, status, type) {
        const { ctx, milestone } = await loadMilestone(user, orgId, projectId, milestoneId);
        allow(ctx, "milestone:manage");
        writable(ctx);
        if (milestone.status === status) return view(milestone);
        const updated = await repo.setMilestoneStatus({
            orgId, projectId, milestoneId, status, now: now(), event: event(user, type, milestone, { progress: progressOf(milestone).percent })
        });
        return view(updated);
    }

    // Checklist edits need an open milestone in a live project.
    async function loadOpenMilestone(user, orgId, projectId, milestoneId) {
        const found = await loadMilestone(user, orgId, projectId, milestoneId);
        writable(found.ctx);
        if (found.milestone.status === "closed") throw conflict("This milestone is closed. Reopen it to change its tasks.", "milestone_closed");
        return found;
    }

    function taskTitle(value) {
        const text = clean(value);
        if (text.length < 1 || text.length > 140) throw badRequest("Task title must be 1-140 characters.");
        return text;
    }
}
