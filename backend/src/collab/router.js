import express from "express";
import { createRateLimiter } from "../rateLimit.js";
import { UUID, handler, idParam, errorHandler } from "../http.js";

const MINUTE = 60_000;

/**
 * Projects and teams, mounted at /api/orgs next to the organization router. Paths look like
 * /:orgId/projects/:projectId/members. Authentication is applied only to the paths this router
 * owns, so unrelated /api/orgs requests are not authenticated twice.
 *
 * The caller's identity comes from req.authUser (set by requireAuth from the verified token).
 * Nothing in a request body or URL is ever treated as "who is acting"; userId parameters always
 * name a target, and the service verifies that target belongs to the organization.
 */
export function createCollabRouter({ service, requireAuth, limits = {}, isValidId = (v) => UUID.test(v) }) {
    const router = express.Router();
    const writes = createRateLimiter({ windowMs: MINUTE, max: limits.write ?? 60 });
    const creates = createRateLimiter({ windowMs: 60 * MINUTE, max: limits.create ?? 20 });
    const bugReports = createRateLimiter({ windowMs: 60 * MINUTE, max: limits.bugReport ?? 30 });
    const userKey = (scope) => (req) => `${scope}:${req.authUser.userId}`;
    const me = (req) => ({ userId: req.authUser.userId, username: req.authUser.username });

    for (const name of ["orgId", "projectId", "teamId", "userId", "milestoneId", "taskId", "bugId", "requestId"]) router.param(name, idParam(isValidId));
    router.use("/:orgId/projects", requireAuth);
    router.use("/:orgId/teams", requireAuth);
    // Every write endpoint shares one per-user budget; creation has a tighter hourly one on top.
    const isWrite = (req) => req.method !== "GET" && req.method !== "HEAD";
    router.use(["/:orgId/projects", "/:orgId/teams"], (req, res, next) =>
        (isWrite(req) ? writes.middleware(userKey("collab-write"))(req, res, next) : next()));

    const p = (req) => req.params;

    // ---- teams ----
    router.get("/:orgId/teams", handler((req) => service.listTeams(me(req), p(req).orgId, req.query)));
    router.post("/:orgId/teams", creates.middleware(userKey("team-create")),
        handler((req, res) => { res.status(201); return service.createTeam(me(req), p(req).orgId, req.body); }));
    router.get("/:orgId/teams/:teamId", handler((req) => service.getTeam(me(req), p(req).orgId, p(req).teamId)));
    router.patch("/:orgId/teams/:teamId", handler((req) => service.updateTeam(me(req), p(req).orgId, p(req).teamId, req.body)));
    router.delete("/:orgId/teams/:teamId", handler((req) => service.deleteTeam(me(req), p(req).orgId, p(req).teamId)));
    router.get("/:orgId/teams/:teamId/members", handler((req) => service.listTeamMembers(me(req), p(req).orgId, p(req).teamId)));
    router.post("/:orgId/teams/:teamId/members",
        handler((req, res) => { res.status(201); return service.addTeamMember(me(req), p(req).orgId, p(req).teamId, req.body); }));
    router.patch("/:orgId/teams/:teamId/members/:userId",
        handler((req) => service.setTeamMemberRole(me(req), p(req).orgId, p(req).teamId, p(req).userId, req.body?.role)));
    router.delete("/:orgId/teams/:teamId/members/:userId",
        handler((req) => service.removeTeamMember(me(req), p(req).orgId, p(req).teamId, p(req).userId)));

    // ---- projects ----
    router.get("/:orgId/projects", handler((req) => service.listProjects(me(req), p(req).orgId, req.query)));
    router.post("/:orgId/projects", creates.middleware(userKey("project-create")),
        handler((req, res) => { res.status(201); return service.createProject(me(req), p(req).orgId, req.body); }));
    router.get("/:orgId/projects/:projectId", handler((req) => service.getProject(me(req), p(req).orgId, p(req).projectId)));
    router.patch("/:orgId/projects/:projectId", handler((req) => service.updateProject(me(req), p(req).orgId, p(req).projectId, req.body)));
    router.post("/:orgId/projects/:projectId/archive", handler((req) => service.archiveProject(me(req), p(req).orgId, p(req).projectId)));
    router.post("/:orgId/projects/:projectId/unarchive", handler((req) => service.unarchiveProject(me(req), p(req).orgId, p(req).projectId)));
    router.get("/:orgId/projects/:projectId/events", handler((req) => service.listProjectEvents(me(req), p(req).orgId, p(req).projectId, req.query)));

    router.get("/:orgId/projects/:projectId/members", handler((req) => service.listProjectMembers(me(req), p(req).orgId, p(req).projectId)));
    router.post("/:orgId/projects/:projectId/members",
        handler((req, res) => { res.status(201); return service.addProjectMember(me(req), p(req).orgId, p(req).projectId, req.body); }));
    router.patch("/:orgId/projects/:projectId/members/:userId",
        handler((req) => service.setProjectMemberRole(me(req), p(req).orgId, p(req).projectId, p(req).userId, req.body?.role)));
    router.delete("/:orgId/projects/:projectId/members/:userId",
        handler((req) => service.removeProjectMember(me(req), p(req).orgId, p(req).projectId, p(req).userId)));

    router.get("/:orgId/projects/:projectId/teams", handler((req) => service.listProjectTeams(me(req), p(req).orgId, p(req).projectId)));
    router.post("/:orgId/projects/:projectId/teams",
        handler((req, res) => { res.status(201); return service.assignTeam(me(req), p(req).orgId, p(req).projectId, req.body); }));
    router.patch("/:orgId/projects/:projectId/teams/:teamId",
        handler((req) => service.setTeamAssignmentRole(me(req), p(req).orgId, p(req).projectId, p(req).teamId, req.body?.role)));
    router.delete("/:orgId/projects/:projectId/teams/:teamId",
        handler((req) => service.unassignTeam(me(req), p(req).orgId, p(req).projectId, p(req).teamId)));

    // ---- milestones ----
    const m = "/:orgId/projects/:projectId/milestones";
    router.get(m, handler((req) => service.listMilestones(me(req), p(req).orgId, p(req).projectId, req.query)));
    router.post(m, handler((req, res) => { res.status(201); return service.createMilestone(me(req), p(req).orgId, p(req).projectId, req.body); }));
    router.get(`${m}/:milestoneId`, handler((req) => service.getMilestone(me(req), p(req).orgId, p(req).projectId, p(req).milestoneId)));
    router.patch(`${m}/:milestoneId`, handler((req) => service.updateMilestone(me(req), p(req).orgId, p(req).projectId, p(req).milestoneId, req.body)));
    router.delete(`${m}/:milestoneId`, handler((req) => service.deleteMilestone(me(req), p(req).orgId, p(req).projectId, p(req).milestoneId)));
    router.post(`${m}/:milestoneId/close`, handler((req) => service.closeMilestone(me(req), p(req).orgId, p(req).projectId, p(req).milestoneId)));
    router.post(`${m}/:milestoneId/reopen`, handler((req) => service.reopenMilestone(me(req), p(req).orgId, p(req).projectId, p(req).milestoneId)));
    router.get(`${m}/:milestoneId/tasks`, handler((req) => service.listTasks(me(req), p(req).orgId, p(req).projectId, p(req).milestoneId)));
    router.post(`${m}/:milestoneId/tasks`,
        handler((req, res) => { res.status(201); return service.addTask(me(req), p(req).orgId, p(req).projectId, p(req).milestoneId, req.body); }));
    router.patch(`${m}/:milestoneId/tasks/:taskId`,
        handler((req) => service.updateTask(me(req), p(req).orgId, p(req).projectId, p(req).milestoneId, p(req).taskId, req.body)));
    router.delete(`${m}/:milestoneId/tasks/:taskId`,
        handler((req) => service.deleteTask(me(req), p(req).orgId, p(req).projectId, p(req).milestoneId, p(req).taskId)));

    // ---- bugs ----
    const b = "/:orgId/projects/:projectId/bugs";
    router.get("/:orgId/projects/:projectId/mentionable", handler((req) => service.listMentionable(me(req), p(req).orgId, p(req).projectId)));
    router.get(b, handler((req) => service.listBugs(me(req), p(req).orgId, p(req).projectId, req.query)));
    router.post(b, bugReports.middleware(userKey("bug-report")),
        handler((req, res) => { res.status(201); return service.reportBug(me(req), p(req).orgId, p(req).projectId, req.body); }));
    router.get(`${b}/:bugId`, handler((req) => service.getBug(me(req), p(req).orgId, p(req).projectId, p(req).bugId)));
    router.patch(`${b}/:bugId`, handler((req) => service.updateBug(me(req), p(req).orgId, p(req).projectId, p(req).bugId, req.body)));
    router.post(`${b}/:bugId/status`, handler((req) => service.changeBugStatus(me(req), p(req).orgId, p(req).projectId, p(req).bugId, req.body?.status)));
    router.get(`${b}/:bugId/history`, handler((req) => service.listBugHistory(me(req), p(req).orgId, p(req).projectId, p(req).bugId, req.query)));
    router.get(`${b}/:bugId/comments`, handler((req) => service.listBugComments(me(req), p(req).orgId, p(req).projectId, p(req).bugId, req.query)));
    router.post(`${b}/:bugId/comments`,
        handler((req, res) => { res.status(201); return service.addBugComment(me(req), p(req).orgId, p(req).projectId, p(req).bugId, req.body); }));
    router.get(`${b}/:bugId/requests`, handler((req) => service.listAssignmentRequests(me(req), p(req).orgId, p(req).projectId, p(req).bugId)));
    router.post(`${b}/:bugId/requests`,
        handler((req, res) => { res.status(201); return service.requestAssignment(me(req), p(req).orgId, p(req).projectId, p(req).bugId, req.body); }));
    router.post(`${b}/:bugId/requests/:requestId/decision`,
        handler((req) => service.decideAssignment(me(req), p(req).orgId, p(req).projectId, p(req).bugId, p(req).requestId, req.body?.decision)));
    router.delete(`${b}/:bugId/resolver`, handler((req) => service.clearResolver(me(req), p(req).orgId, p(req).projectId, p(req).bugId)));

    router.use(errorHandler("collab router"));
    return router;
}

/**
 * In-app notifications, mounted at /api/notifications. They belong to the signed-in user, never to an
 * organization, so there is no id in the path to tamper with: the user always comes from the token.
 */
export function createNotificationRouter({ service, requireAuth, limits = {} }) {
    const router = express.Router();
    const writes = createRateLimiter({ windowMs: MINUTE, max: limits.write ?? 60 });
    const me = (req) => ({ userId: req.authUser.userId, username: req.authUser.username });
    router.use(requireAuth);
    router.get("/", handler((req) => service.listNotifications(me(req), req.query)));
    router.get("/unread-count", handler((req) => service.unreadNotificationCount(me(req))));
    router.post("/read", writes.middleware((req) => `notif-write:${req.authUser.userId}`), handler((req) => service.markNotificationsRead(me(req), req.body)));
    router.use(errorHandler("notification router"));
    return router;
}
