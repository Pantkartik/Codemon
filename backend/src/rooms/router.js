import express from "express";
import { handler, errorHandler } from "../http.js";
import { createRateLimiter } from "../rateLimit.js";

const MINUTE = 60_000;

/**
 * Mounts at /api. `requireAuth` must set req.authUser = { userId, username }.
 * `onDeleted(roomId)` lets the caller evict anyone still connected. Creation is rate limited because a
 * "passkey already used" answer reveals that a passkey exists, so it must not be a free guessing oracle.
 */
export function createRoomRouter({ service, live, requireAuth, onDeleted = () => {}, limits = {} }) {
    const router = express.Router();
    const createLimiter = createRateLimiter({ windowMs: 15 * MINUTE, max: limits.create ?? 30 });
    const me = (req) => ({ userId: req.authUser.userId, username: req.authUser.username });

    router.get("/rooms", requireAuth, handler(async (req) => {
        const rooms = await service.listRooms(me(req));
        return rooms.map((r) => ({ ...r, ...live.stats(r.id) }));
    }));

    router.post("/room/create", requireAuth, createLimiter.middleware((req) => `room:${req.authUser.userId}`),
        handler(async (req) => ({ success: true, room: await service.createRoom(me(req), req.body) })));

    router.delete("/room/:id", requireAuth, handler(async (req) => {
        const result = await service.deleteRoom(me(req), req.params.id);
        onDeleted(result.id);
        return { success: true };
    }));

    router.use(errorHandler("rooms"));
    return router;
}
