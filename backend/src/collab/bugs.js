import { BUG_LIMIT_PER_PROJECT, COMMENT_LIMIT_PER_BUG } from "../config.js";
import { badRequest, conflict, forbidden, notFound } from "../orgs/errors.js";
import { canInProject, canResolveBugs } from "./access.js";
import { ACTIVE_STATUSES, BUG_STATUSES, BUG_TYPES, PRIORITIES, SEVERITIES, TRANSITIONS, allowedTransitions } from "./bugRules.js";
import { decodeCursor, encodeCursor, pageSize, paginate } from "./cursor.js";
import { clean, cleanText, isUuid } from "./text.js";

const missingBug = () => notFound("Bug not found.");
const MENTION = /(?<![\w@])@([A-Za-z0-9_-]{3,24})/g;
const MAX_MENTIONS = 10;
const REPORTER_EDITABLE = ["open", "triaged", "reopened"];

/**
 * Bug tracker use-cases, built on the collab service's authorization helpers:
 *   loadProject  404 unless the caller has a project role
 *   allow        a named permission from access.js
 *   writable     archived projects are read-only
 * Beyond role permissions, three "capacities" matter per bug: lead (holds bug:triage), reporter
 * (filed it) and resolver (assignment approved). The status workflow in bugRules.js says which
 * capacity may make which move. Reporters and resolvers only keep those powers while they still
 * hold a project role that can comment, so downgrading someone to viewer takes them away.
 *
 * `roleOf(orgId, projectId, userId)` is the effective project role of any user (or null).
 * `listAudience(orgId, projectId)` is everyone who can currently open the project: the pool for @mentions.
 */
export function createBugUseCases({ repo, loadProject, allow, writable, actorOf, now, roleOf, listAudience, limits = {} }) {
    const bugCap = limits.bugs ?? BUG_LIMIT_PER_PROJECT;
    const commentCap = limits.comments ?? COMMENT_LIMIT_PER_BUG;

    const person = (id, name) => (id ? { id, name } : null);
    const bugView = (b) => ({
        id: b.id, number: b.number, key: `${b.projectKey}-${b.number}`, title: b.title, type: b.type, severity: b.severity,
        priority: b.priority, status: b.status, steps: b.steps, expected: b.expected, actual: b.actual,
        environment: b.environment, codeRef: b.codeRef, reporter: person(b.reporterId, b.reporterName),
        resolver: person(b.resolverId, b.resolverName), milestone: b.milestoneId ? { id: b.milestoneId, title: b.milestoneTitle } : null,
        createdAt: b.createdAt, updatedAt: b.updatedAt, closedAt: b.closedAt
    });

    function capacities(ctx, bug, user) {
        const canComment = canInProject(ctx.role, "bug:comment");
        return {
            lead: canInProject(ctx.role, "bug:triage"),
            reporter: canComment && bug.reporterId === user.userId,
            resolver: canComment && bug.resolverId === user.userId
        };
    }
    const canEditFields = (cap, bug) => bug.status !== "closed" && (cap.lead || (cap.reporter && REPORTER_EDITABLE.includes(bug.status)));

    // What the caller may do with this bug right now. The server decides once; the UI only reflects it.
    function permissionsFor(ctx, bug, user) {
        const cap = capacities(ctx, bug, user);
        const open = bug.status !== "closed";
        return {
            canEdit: canEditFields(cap, bug),
            canTriage: cap.lead && open,
            canComment: canInProject(ctx.role, "bug:comment"),
            canRequestAssignment: canInProject(ctx.role, "bug:request") && open && bug.resolverId !== user.userId,
            canAssign: cap.lead,
            transitions: allowedTransitions(bug.status, cap)
        };
    }

    async function loadBug(user, orgId, projectId, bugId) {
        const ctx = await loadProject(user, orgId, projectId);
        const bug = isUuid(bugId) ? await repo.getBug(orgId, projectId, bugId) : null;
        if (!bug) throw missingBug();
        return { ctx, bug };
    }
    const bugEvent = (user, type, bug, extra = {}) => ({
        ...actorOf(user), type, payload: { bugId: bug.id, bugNumber: bug.number, bugTitle: bug.title, ...extra }
    });

    const text = (value, max, label, { required = false } = {}) => {
        const out = cleanText(value, max, label);
        if (required && !out) throw badRequest(`${label} is required.`);
        return out;
    };
    const oneOf = (value, list, label) => {
        if (!list.includes(value)) throw badRequest(`${label} must be one of: ${list.join(", ")}.`);
        return value;
    };

    async function checkMilestone(orgId, projectId, milestoneId) {
        if (milestoneId === null) return null;
        if (!isUuid(milestoneId) || !(await repo.getMilestone(orgId, projectId, milestoneId))) {
            throw badRequest("Milestone not found in this project.", "bad_milestone");
        }
        return milestoneId;
    }

    // Everything a reporter may set. Priority and milestone are triage decisions and checked separately.
    function descriptive(input, { partial }) {
        const out = {};
        const has = (k) => !partial || input[k] !== undefined;
        if (has("title")) {
            out.title = clean(input.title);
            if (out.title.length < 5 || out.title.length > 120) throw badRequest("Title must be 5-120 characters.");
        }
        if (has("type")) out.type = oneOf(input.type, BUG_TYPES, "Type");
        if (has("severity")) out.severity = oneOf(input.severity, SEVERITIES, "Severity");
        if (has("steps")) out.steps = text(input.steps, 4000, "Steps to reproduce", { required: true });
        if (has("expected")) out.expected = text(input.expected, 2000, "Expected result", { required: true });
        if (has("actual")) out.actual = text(input.actual, 2000, "Actual result", { required: true });
        if (has("environment")) out.environment = text(input.environment, 500, "Environment");
        if (has("codeRef")) {
            out.codeRef = clean(input.codeRef);
            if (out.codeRef.length > 300) throw badRequest("Code reference must be at most 300 characters.");
        }
        return out;
    }
    const triageFields = (input, cap) => {
        const given = ["priority", "milestoneId"].filter((k) => input[k] !== undefined);
        if (given.length && !cap) throw forbidden("Only a project lead can set priority or milestone.");
        const out = {};
        if (input.priority !== undefined) out.priority = oneOf(input.priority, PRIORITIES, "Priority");
        if (input.milestoneId !== undefined) out.milestoneId = input.milestoneId === "" ? null : input.milestoneId;
        return out;
    };

    function mentionsIn(body, audience, authorId) {
        const byName = new Map(audience.map((a) => [a.username, a]));
        const lower = new Map();
        for (const a of audience) lower.set(a.username.toLowerCase(), lower.has(a.username.toLowerCase()) ? null : a);
        const found = new Map();
        for (const [, name] of body.matchAll(MENTION)) {
            const hit = byName.get(name) ?? lower.get(name.toLowerCase());
            if (hit && hit.userId !== authorId && found.size < MAX_MENTIONS) found.set(hit.userId, hit);
        }
        return [...found.values()];
    }

    const eventView = (e) => ({ id: e.id, type: e.type, actorId: e.actorId, actor: e.actorName, payload: e.payload, createdAt: e.createdAt });
    const requestView = (r) => ({
        id: r.id, requester: person(r.requesterId, r.requesterName), message: r.message, status: r.status,
        decidedAt: r.decidedAt, createdAt: r.createdAt
    });

    return {
        async reportBug(user, orgId, projectId, input = {}) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "bug:report");
            writable(ctx);
            const fields = { ...descriptive(input, { partial: false }), priority: "medium" };
            Object.assign(fields, triageFields(input, canInProject(ctx.role, "bug:triage")));
            if (fields.milestoneId !== undefined) fields.milestoneId = await checkMilestone(orgId, projectId, fields.milestoneId);
            if ((await repo.countBugs(orgId, projectId)) >= bugCap) throw conflict(`A project can have at most ${bugCap} bugs.`, "bug_limit");
            const created = await repo.createBug({
                orgId, projectId, fields, reporterId: user.userId, reporterName: user.username,
                event: { ...actorOf(user), type: "bug.reported", payload: { bugTitle: fields.title, type: fields.type, severity: fields.severity } }
            });
            if (!created) throw notFound("Project not found.");
            return { ...bugView(created), permissions: permissionsFor(ctx, created, user) };
        },

        async listBugs(user, orgId, projectId, query = {}) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:view");
            const filters = {};
            const status = query.status ?? "active";
            if (status === "active") filters.statuses = [...ACTIVE_STATUSES];
            else if (status !== "all") filters.statuses = [oneOf(status, BUG_STATUSES, "status")];
            if (query.severity !== undefined) filters.severity = oneOf(query.severity, SEVERITIES, "severity");
            if (query.type !== undefined) filters.type = oneOf(query.type, BUG_TYPES, "type");
            if (query.resolver === "me") filters.resolverId = user.userId;
            else if (query.resolver !== undefined) throw badRequest("resolver may only be me.");
            if (query.reporter === "me") filters.reporterId = user.userId;
            else if (query.reporter !== undefined) throw badRequest("reporter may only be me.");
            if (query.milestone !== undefined) {
                if (!isUuid(query.milestone)) throw badRequest("Invalid milestone.");
                filters.milestoneId = query.milestone;
            }
            const size = pageSize(query.limit);
            const rows = await repo.listBugs({ orgId, projectId, filters, limit: size + 1, after: decodeCursor(query.cursor) });
            const { page, nextCursor } = paginate(rows, size);
            return { items: page.map(bugView), nextCursor };
        },

        async getBug(user, orgId, projectId, bugId) {
            const { ctx, bug } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "project:view");
            return { ...bugView(bug), permissions: permissionsFor(ctx, bug, user) };
        },

        async updateBug(user, orgId, projectId, bugId, input = {}) {
            const { ctx, bug } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "project:view");
            writable(ctx);
            const cap = capacities(ctx, bug, user);
            if (bug.status === "closed") throw conflict("This bug is closed. Reopen it to change it.", "bug_closed");
            if (!canEditFields(cap, bug)) throw forbidden();
            const patch = { ...descriptive(input, { partial: true }), ...triageFields(input, cap.lead) };
            if (patch.milestoneId !== undefined) patch.milestoneId = await checkMilestone(orgId, projectId, patch.milestoneId);
            const changed = Object.keys(patch).filter((k) => patch[k] !== (k === "milestoneId" ? bug.milestoneId : bug[k]));
            if (!changed.length) return { ...bugView(bug), permissions: permissionsFor(ctx, bug, user) };
            const updated = await repo.updateBug({ orgId, projectId, bugId, patch, event: bugEvent(user, "bug.updated", bug, { changed }) });
            if (!updated) throw missingBug();
            if (updated === "bad_milestone") throw badRequest("Milestone not found in this project.", "bad_milestone");
            return { ...bugView(updated), permissions: permissionsFor(ctx, updated, user) };
        },

        async changeBugStatus(user, orgId, projectId, bugId, to) {
            const { ctx, bug } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "project:view");
            writable(ctx);
            if (typeof to !== "string" || !BUG_STATUSES.includes(to)) throw badRequest(`status must be one of: ${BUG_STATUSES.join(", ")}.`);
            if (!TRANSITIONS[bug.status]?.[to]) throw conflict(`A ${bug.status.replace("_", " ")} bug cannot move to ${to.replace("_", " ")}.`, "invalid_transition");
            if (!allowedTransitions(bug.status, capacities(ctx, bug, user)).includes(to)) throw forbidden();
            const updated = await repo.setBugStatus({
                orgId, projectId, bugId, status: to, now: now(), event: bugEvent(user, "bug.status_changed", bug, { from: bug.status, to })
            });
            if (!updated) throw missingBug();
            return { ...bugView(updated), permissions: permissionsFor(ctx, updated, user) };
        },

        // ---- comments and @mentions ----
        async addBugComment(user, orgId, projectId, bugId, input = {}) {
            const { ctx, bug } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "bug:comment");
            writable(ctx);
            const body = text(input.body, 4000, "Comment", { required: true });
            if ((await repo.countComments(orgId, bugId)) >= commentCap) throw conflict(`A bug can have at most ${commentCap} comments.`, "comment_limit");
            // Only people who can currently open this project can be mentioned: anyone else would be pinged
            // about a bug they cannot see, and the ping would confirm it exists.
            const mentioned = mentionsIn(body, await listAudience(orgId, projectId), user.userId);
            const created = await repo.addComment({
                orgId, projectId, bugId, authorId: user.userId, authorName: user.username, body,
                notifications: mentioned.map((m) => ({ userId: m.userId, type: "mention" })),
                event: bugEvent(user, "bug.commented", bug, { mentioned: mentioned.map((m) => m.username) })
            });
            if (!created) throw missingBug();
            return { id: created.id, author: person(created.authorId, created.authorName), body: created.body, createdAt: created.createdAt, mentioned: mentioned.map((m) => m.username) };
        },

        async listBugComments(user, orgId, projectId, bugId, { limit, cursor } = {}) {
            const { ctx } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "project:view");
            const size = pageSize(limit);
            const rows = await repo.listComments({ orgId, projectId, bugId, limit: size + 1, after: decodeCursor(cursor) });
            const page = rows.slice(0, size);
            return {
                items: page.map((c) => ({ id: c.id, author: person(c.authorId, c.authorName), body: c.body, createdAt: c.createdAt })),
                nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null
            };
        },

        async listMentionable(user, orgId, projectId) {
            const ctx = await loadProject(user, orgId, projectId);
            allow(ctx, "project:view");
            return (await listAudience(orgId, projectId)).sort((a, b) => a.username.localeCompare(b.username));
        },

        // ---- assignment: anyone who can fix asks, a lead approves, the approved person becomes the resolver ----
        async requestAssignment(user, orgId, projectId, bugId, input = {}) {
            const { ctx, bug } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "bug:request");
            writable(ctx);
            if (bug.status === "closed") throw conflict("This bug is closed.", "bug_closed");
            if (bug.resolverId === user.userId) throw conflict("You are already the resolver of this bug.", "already_resolver");
            const message = text(input.message, 500, "Message");
            const outcome = await repo.createRequest({
                orgId, projectId, bugId, requesterId: user.userId, requesterName: user.username, message,
                event: bugEvent(user, "bug.assignment_requested", bug, { requesterId: user.userId, requester: user.username })
            });
            if (!outcome) throw missingBug();
            if (outcome === "exists") throw conflict("You already have a pending request for this bug.", "request_pending");
            return requestView(outcome);
        },

        async listAssignmentRequests(user, orgId, projectId, bugId) {
            const { ctx } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "project:view");
            return (await repo.listRequests(orgId, projectId, bugId)).map(requestView);
        },

        async decideAssignment(user, orgId, projectId, bugId, requestId, decision) {
            const { ctx, bug } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "bug:assign");
            writable(ctx);
            if (decision !== "approve" && decision !== "reject") throw badRequest("decision must be approve or reject.");
            const request = isUuid(requestId) ? await repo.getRequest(orgId, projectId, bugId, requestId) : null;
            if (!request) throw notFound("Request not found.");
            if (request.status !== "pending") throw conflict("That request has already been decided.", "request_decided");
            const approving = decision === "approve";
            if (approving) {
                if (bug.status === "closed") throw conflict("This bug is closed.", "bug_closed");
                // Re-check at decision time: the requester may have been downgraded or removed since asking.
                if (!canResolveBugs(await roleOf(orgId, projectId, request.requesterId))) {
                    throw conflict("That person can no longer be assigned to this project's bugs.", "not_eligible");
                }
            }
            const decided = await repo.decideRequest({
                orgId, projectId, bugId, requestId, decision: approving ? "approved" : "rejected", decidedBy: user.userId, now: now(),
                event: bugEvent(user, approving ? "bug.assignment_approved" : "bug.assignment_rejected", bug, {
                    requestId, requesterId: request.requesterId, resolver: request.requesterName
                }),
                notification: { userId: request.requesterId, type: approving ? "assignment_approved" : "assignment_rejected", actorId: user.userId, actorName: user.username }
            });
            if (!decided) throw conflict("That request has already been decided.", "request_decided");
            return { request: requestView(decided), bug: bugView(await repo.getBug(orgId, projectId, bugId)) };
        },

        async clearResolver(user, orgId, projectId, bugId) {
            const { ctx, bug } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "bug:assign");
            writable(ctx);
            if (!bug.resolverId) return bugView(bug);
            const updated = await repo.setResolver({
                orgId, projectId, bugId, resolverId: null, event: bugEvent(user, "bug.unassigned", bug, { previous: bug.resolverName })
            });
            return bugView(updated);
        },

        // ---- history of one bug ----
        async listBugHistory(user, orgId, projectId, bugId, { limit, before } = {}) {
            const { ctx } = await loadBug(user, orgId, projectId, bugId);
            allow(ctx, "project:view");
            const size = pageSize(limit);
            let beforeId = null;
            if (before !== undefined && before !== "") {
                beforeId = Number(before);
                if (!Number.isSafeInteger(beforeId) || beforeId < 1) throw badRequest("Invalid cursor.", "bad_cursor");
            }
            const rows = await repo.listEvents({ orgId, projectId, bugId, limit: size + 1, before: beforeId });
            return { items: rows.slice(0, size).map(eventView), nextCursor: rows.length > size ? String(rows[size - 1].id) : null };
        },

        // ---- notifications (per user, across organizations) ----
        async listNotifications(user, { unread, limit, cursor } = {}) {
            const size = pageSize(limit);
            const rows = await repo.listNotifications({ userId: user.userId, unreadOnly: unread === "true" || unread === true, limit: size + 1, after: decodeCursor(cursor) });
            const page = rows.slice(0, size);
            // Re-check access now: someone who lost access to a project no longer sees what happened in it.
            const access = new Map();
            const visible = [];
            for (const n of page) {
                const key = `${n.orgId}:${n.projectId}`;
                if (!access.has(key)) access.set(key, Boolean(await roleOf(n.orgId, n.projectId, user.userId)));
                if (access.get(key)) visible.push(n);
            }
            return {
                items: visible.map((n) => ({
                    id: n.id, type: n.type, orgId: n.orgId, projectId: n.projectId, projectKey: n.projectKey, bugId: n.bugId,
                    bugKey: `${n.projectKey}-${n.bugNumber}`, bugTitle: n.bugTitle, actor: n.actorName, createdAt: n.createdAt, read: Boolean(n.readAt)
                })),
                nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null
            };
        },

        unreadNotificationCount: async (user) => ({ unread: await repo.countUnread(user.userId) }),

        async markNotificationsRead(user, input = {}) {
            let ids = null;
            if (input.all !== true) {
                if (!Array.isArray(input.ids) || input.ids.length === 0 || input.ids.length > 100 || !input.ids.every(isUuid)) {
                    throw badRequest("Send { all: true } or { ids: [up to 100 notification ids] }.");
                }
                ids = input.ids;
            }
            return { marked: await repo.markRead({ userId: user.userId, ids, now: now() }) };
        }
    };
}
