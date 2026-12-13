import { getPool } from "../db/pool.js";

const UNIQUE_VIOLATION = "23505";
const room = (r) => r && {
    id: r.id, type: r.type, ownerId: r.owner_id, ownerName: r.owner_name,
    passkeyHash: r.passkey_hash, createdAt: r.created_at
};
const SELECT = "select r.*, u.username as owner_name from rooms r join users u on u.id = r.owner_id";

/** PostgreSQL implementation of the room repository contract. */
export function createPgRoomRepository(db = getPool()) {
    const q = (text, params) => db.query(text, params);
    return {
        async createRoom({ id, type, ownerId, passkeyHash }) {
            try {
                await q("insert into rooms (id, type, owner_id, passkey_hash) values ($1, $2, $3, $4)", [id, type, ownerId, passkeyHash ?? null]);
            } catch (error) {
                if (error?.code !== UNIQUE_VIOLATION) throw error;
                // Two different unique constraints can fire; tell the caller which one.
                throw Object.assign(new Error("duplicate"), { code: /passkey/.test(error.constraint ?? "") ? "PASSKEY_TAKEN" : "ROOM_EXISTS" });
            }
            return room((await q(`${SELECT} where r.id = $1`, [id])).rows[0]);
        },
        getRoom: async (id) => room((await q(`${SELECT} where r.id = $1`, [id])).rows[0]),
        async listVisible(userId) {
            const { rows } = await q(`${SELECT} where r.owner_id = $1 or r.type = 'public' order by r.created_at`, [userId]);
            return rows.map(room);
        },
        async deleteRoom(id) {
            const deleted = (await q("delete from rooms where id = $1", [id])).rowCount > 0;
            // The editor document is stored under y-<roomId>; drop it so a later room with the same ID starts empty.
            if (deleted) await q("delete from yjs_documents where name = $1", [`y-${id}`]);
            return deleted;
        }
    };
}
