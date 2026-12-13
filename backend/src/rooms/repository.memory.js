// In-memory repository: the executable specification of repository.pg.js, used by unit tests.
const taken = (code) => Object.assign(new Error(code), { code });

export function createMemoryRoomRepository() {
    const rooms = new Map();
    return {
        async createRoom({ id, type, ownerId, ownerName, passkeyHash }) {
            if (rooms.has(id)) throw taken("ROOM_EXISTS");
            if (passkeyHash && [...rooms.values()].some((r) => r.passkeyHash === passkeyHash)) throw taken("PASSKEY_TAKEN");
            const room = { id, type, ownerId, ownerName, passkeyHash: passkeyHash ?? null, createdAt: new Date() };
            rooms.set(id, room);
            return { ...room };
        },
        async getRoom(id) {
            const room = rooms.get(id);
            return room ? { ...room } : null;
        },
        // Rooms a user may see: their own (any type) and everyone's public rooms.
        async listVisible(userId) {
            return [...rooms.values()]
                .filter((r) => r.ownerId === userId || r.type === "public")
                .sort((a, b) => a.createdAt - b.createdAt)
                .map((r) => ({ ...r }));
        },
        async deleteRoom(id) { return rooms.delete(id); }
    };
}
