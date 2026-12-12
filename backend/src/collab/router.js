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
    const userKey = (scope) => (req) => `${scope}:${req.authUser.userId}`;
    const me = (req) => ({ userId: req.authUser.userId, username: req.authUser.username });

    for (const name of ["orgId", "projectId", "teamId", "userId", "milestoneId", "taskId"]) router.param(name, idParam(isValidId));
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

    router.use(errorHandler("collab router"));
    return router;
}
