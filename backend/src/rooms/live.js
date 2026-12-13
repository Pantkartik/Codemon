// Who is connected to which room right now. Purely in memory and rebuilt from sockets, so it can be lost on
// a restart without losing any room (rooms themselves are stored). No socket.io in here: every method
// returns what happened and the caller sends the messages, which keeps the rules testable.

export const PUBLIC_ROOM_LIMIT = 20;

export function createLiveRooms() {
    const states = new Map(); // roomId -> { ownerId, users:Set<socketId>, members:Map<userId,Set<socketId>>, pending:Map<socketId,{username,userId}>, adminSocketId }

    const stateFor = (room) => {
        let s = states.get(room.id);
        if (!s) {
            s = { ownerId: room.ownerId, users: new Set(), members: new Map(), pending: new Map(), adminSocketId: null };
            states.set(room.id, s);
        }
        return s;
    };
    const add = (s, { socketId, userId }) => {
        s.users.add(socketId);
        if (!s.members.has(userId)) s.members.set(userId, new Set());
        s.members.get(userId).add(socketId);
    };
    const pendingList = (roomId, s) => [...s.pending].map(([socketId, p]) => ({ socketId, username: p.username, roomId }));

    return {
        /**
         * Decide a join. `passkeyOk` is only consulted for private rooms. The creator is never asked for a
         * passkey and never waits for approval: it is their room, and they take the admin seat.
         * Returns { status: "joined", isAdmin, demotedSocketId? } | { status: "pending", adminSocketId, request }
         *       | { status: "denied", message }.
         */
        join(room, { socketId, userId, username }, passkeyOk) {
            const s = stateFor(room);
            if (s.users.has(socketId)) return { status: "joined", isAdmin: s.adminSocketId === socketId };
            const owner = room.ownerId === userId;

            if (!owner) {
                if (room.type === "public" && s.users.size >= PUBLIC_ROOM_LIMIT) return { status: "denied", message: "Room is full (max 20)" };
                if (room.type === "private") {
                    if (!passkeyOk) return { status: "denied", message: "Invalid passkey" };
                    if (s.users.size > 0 && s.adminSocketId) {
                        s.pending.set(socketId, { username, userId });
                        return { status: "pending", adminSocketId: s.adminSocketId, request: { socketId, username, roomId: room.id } };
                    }
                }
            }

            const previousAdmin = s.adminSocketId;
            add(s, { socketId, userId });
            if (owner || !previousAdmin) s.adminSocketId = socketId;
            const demotedSocketId = owner && previousAdmin && previousAdmin !== socketId ? previousAdmin : undefined;
            return { status: "joined", isAdmin: s.adminSocketId === socketId, demotedSocketId, forwardPending: owner ? pendingList(room.id, s) : [] };
        },

        /** The admin answers a waiting request. Returns the requester to notify, or null if the call is not valid. */
        decide(roomId, adminSocketId, reqSocketId, approved) {
            const s = states.get(roomId);
            if (!s || s.adminSocketId !== adminSocketId || !s.pending.has(reqSocketId)) return null;
            const { userId } = s.pending.get(reqSocketId);
            s.pending.delete(reqSocketId);
            if (approved) add(s, { socketId: reqSocketId, userId });
            return { socketId: reqSocketId, userId, approved };
        },

        cancel(roomId, socketId) { states.get(roomId)?.pending.delete(socketId); },
        /** A socket dropped while waiting for approval somewhere: forget its request. */
        cancelEverywhere(socketId) { for (const s of states.values()) s.pending.delete(socketId); },

        /** A socket left or dropped. If it was the admin, hand the seat on (the creator first). */
        leave(roomId, socketId, userId) {
            const s = states.get(roomId);
            if (!s) return {};
            s.users.delete(socketId);
            s.pending.delete(socketId);
            const mine = s.members.get(userId);
            mine?.delete(socketId);
            if (mine?.size === 0) s.members.delete(userId);
            if (s.users.size === 0 && s.pending.size === 0) { states.delete(roomId); return {}; }
            if (s.adminSocketId !== socketId) return {};
            const ownerSocket = [...(s.members.get(s.ownerId) ?? [])][0];
            s.adminSocketId = ownerSocket ?? [...s.users][0] ?? null;
            return s.adminSocketId ? { promotedSocketId: s.adminSocketId, forwardPending: pendingList(roomId, s) } : {};
        },

        /** The room was deleted: everyone is out. Returns the sockets to notify. */
        close(roomId) {
            const s = states.get(roomId);
            states.delete(roomId);
            return s ? [...s.users, ...s.pending.keys()] : [];
        },

        isMember: (roomId, userId) => Boolean(states.get(roomId)?.members.get(userId)?.size),
        stats(roomId) {
            const s = states.get(roomId);
            return { usersCount: s?.users.size ?? 0, hasAdmin: Boolean(s?.adminSocketId) };
        }
    };
}
