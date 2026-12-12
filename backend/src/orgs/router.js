import express from "express";
import { isDatabaseUnavailable, isDatabaseMisconfigured, describeError } from "../db/pool.js";
import { APP_URL } from "../config.js";
import { AppError, badRequest, notFound } from "./errors.js";
import { createRateLimiter } from "../rateLimit.js";

const MINUTE = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Express 4 does not catch async rejections; this adapter does.
const handler = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then(
    (result) => { if (!res.headersSent) res.json(result ?? { ok: true }); },
    next
);

// Malformed ids are treated as "not found", never as a 500.
const idParam = (isValidId) => (_req, _res, next, value) => (isValidId(value) ? next() : next(notFound()));

/**
 * Mounts under /api/orgs. `requireAuth` must set req.authUser = { userId, username }.
 * Rate limits are the brute-force defence for org codes and invite tokens.
 */
export function createOrgRouter({ service, requireAuth, limits = {}, isValidId = (v) => UUID.test(v) }) {
    const router = express.Router();
    const ip = (req) => req.ip || "unknown";
    const joinLimiter = createRateLimiter({ windowMs: 15 * MINUTE, max: limits.join ?? 10 });
    const createLimiter = createRateLimiter({ windowMs: 60 * MINUTE, max: limits.create ?? 10 });
    const inviteLimiter = createRateLimiter({ windowMs: 15 * MINUTE, max: limits.invite ?? 30 });

    router.use(requireAuth);
    router.param("orgId", idParam(isValidId));
    router.param("inviteId", idParam(isValidId));

    const me = (req) => ({ userId: req.authUser.userId, username: req.authUser.username });

    router.get("/", handler((req) => service.listMine(me(req))));

    router.post("/", createLimiter.middleware((req) => `create:${req.authUser.userId}`),
        handler(async (req, res) => { res.status(201); return service.createOrg(me(req), req.body?.name); }));

    // Key on user and IP so one account cannot guess codes from many addresses
    // and one address cannot guess from many accounts.
    router.post("/join/code", joinLimiter.middleware((req) => `join:${req.authUser.userId}:${ip(req)}`),
        handler((req) => service.joinByCode(me(req), req.body?.code)));

    router.post("/join/invite", joinLimiter.middleware((req) => `join:${req.authUser.userId}:${ip(req)}`),
        handler((req) => {
            if (typeof req.body?.token !== "string") throw badRequest("Invite token is required.");
            return service.joinByInvite(me(req), req.body.token);
        }));

    router.get("/:orgId", handler((req) => service.getOrg(me(req), req.params.orgId)));
    router.delete("/:orgId", handler((req) => service.deleteOrg(me(req), req.params.orgId)));

    router.get("/:orgId/members", handler((req) => service.listMembers(me(req), req.params.orgId)));
    router.post("/:orgId/members", handler((req) => service.addMember(me(req), req.params.orgId, req.body?.username)));
    router.delete("/:orgId/members/me", handler((req) => service.leave(me(req), req.params.orgId)));
    router.delete("/:orgId/members/:userId", handler((req) => service.removeMember(me(req), req.params.orgId, req.params.userId)));
    router.patch("/:orgId/members/:userId", handler((req) => service.setRole(me(req), req.params.orgId, req.params.userId, req.body?.role)));

    router.post("/:orgId/code/rotate", handler((req) => service.rotateCode(me(req), req.params.orgId)));

    router.get("/:orgId/invites", handler((req) => service.listInvites(me(req), req.params.orgId)));
    router.post("/:orgId/invites", inviteLimiter.middleware((req) => `invite:${req.authUser.userId}`),
        handler(async (req, res) => {
            const invite = await service.createInvite(me(req), req.params.orgId, {
                ttlHours: req.body?.ttlHours, maxUses: req.body?.maxUses
            });
            res.status(201);
            return { ...invite, url: `${APP_URL}/join/${invite.token}` };
        }));
    router.delete("/:orgId/invites/:inviteId", handler((req) => service.revokeInvite(me(req), req.params.orgId, req.params.inviteId)));

    // eslint-disable-next-line no-unused-vars
    router.use((error, _req, res, _next) => {
        if (error instanceof AppError) return res.status(error.status).json({ code: error.code, message: error.message });
        if (isDatabaseMisconfigured(error)) {
            console.error(`org router: database misconfigured: ${describeError(error)}`);
            return res.status(503).json({ code: "unavailable", message: "The server database is not configured correctly." });
        }
        if (isDatabaseUnavailable(error)) {
            console.error(`org router: database unavailable: ${describeError(error)}`);
            return res.status(503).json({ code: "unavailable", message: "The database is unavailable. Try again shortly." });
        }
        console.error("org router error", error);
        return res.status(500).json({ code: "internal", message: "Something went wrong." });
    });

    return router;
}
