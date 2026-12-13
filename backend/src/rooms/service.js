import { badRequest, conflict, forbidden, notFound } from "../orgs/errors.js";
import { validatePasskey, hashPasskey, passkeyMatches } from "./passkeys.js";

export const ROOM_ID_MAX = 64;

// "org:" ids address organization workspaces in the realtime layer; a user-made room must not collide.
function validateRoomId(raw) {
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!id) return { error: "Room ID is required" };
    if (id.length > ROOM_ID_MAX) return { error: `Room ID can be at most ${ROOM_ID_MAX} characters.` };
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(id)) return { error: "Room ID cannot contain control characters." };
    if (/^org:/i.test(id)) return { error: "Room IDs cannot start with \"org:\"." };
    return { id };
}

/**
 * Room records: creation, listing, ownership and passkey checks. Who is online right now is a separate
 * concern (live.js); this layer is what survives a refresh or a restart.
 * `secret` is a function so a missing key fails the request, not the boot.
 */
export function createRoomService({ repo, secret }) {
    const toView = (room, userId) => ({
        id: room.id, type: room.type, ownerName: room.ownerName, mine: room.ownerId === userId
    });

    return {
        async createRoom(user, { id, type, passkey } = {}) {
            const checked = validateRoomId(id);
            if (checked.error) throw badRequest(checked.error);
            if (type !== "public" && type !== "private") throw badRequest("Room type must be public or private");
            let passkeyHash = null;
            if (type === "private") {
                const problem = validatePasskey(passkey);
                if (problem) throw badRequest(problem, "invalid_passkey");
                passkeyHash = hashPasskey(passkey, secret());
            }
            try {
                const room = await repo.createRoom({ id: checked.id, type, ownerId: user.userId, ownerName: user.username, passkeyHash });
                return toView(room, user.userId);
            } catch (error) {
                if (error?.code === "ROOM_EXISTS") throw conflict("Room already exists", "room_exists");
                if (error?.code === "PASSKEY_TAKEN") throw conflict("That passkey is already used by another room. Choose a different one.", "passkey_taken");
                throw error;
            }
        },

        /** Own rooms (any type) plus public rooms; other people's private rooms are never listed. */
        async listRooms(user) {
            return (await repo.listVisible(user.userId)).map((r) => toView(r, user.userId));
        },

        getRoom: (id) => repo.getRoom(id),

        isOwner: (room, userId) => room.ownerId === userId,
        checkPasskey: (room, passkey) => room.type === "private" && passkeyMatches(passkey, room.passkeyHash, secret()),

        async deleteRoom(user, id) {
            const room = await repo.getRoom(id);
            if (!room) throw notFound("Room not found");
            if (room.ownerId !== user.userId) throw forbidden("Only the room's creator can delete it.");
            await repo.deleteRoom(id);
            return { id };
        }
    };
}
