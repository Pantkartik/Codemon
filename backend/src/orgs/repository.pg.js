import { getPool, withTransaction } from "../db/pool.js";

const org = (r) => r && { id: r.id, name: r.name, code: r.code, ownerId: r.owner_id, memberCount: r.member_count, createdAt: r.created_at };
const invite = (r) => r && {
    id: r.id, orgId: r.org_id, tokenHash: r.token_hash, createdBy: r.created_by, expiresAt: r.expires_at,
    maxUses: r.max_uses, uses: r.uses, revokedAt: r.revoked_at, createdAt: r.created_at
};
const member = (r) => ({ orgId: r.org_id, userId: r.user_id, username: r.username, role: r.role, joinedAt: r.joined_at });

const MEMBER_SELECT = `select m.org_id, m.user_id, m.role, m.joined_at, u.username
                         from memberships m join users u on u.id = m.user_id`;

/** PostgreSQL implementation of the organization repository contract. */
export function createPgRepository(db = getPool()) {
    const q = (text, params) => db.query(text, params);

    return {
        async createOrg({ name, ownerId, code }) {
            return withTransaction(async (c) => {
                const { rows } = await c.query(
                    "insert into organizations (name, code, owner_id, member_count) values ($1, $2, $3, 1) returning *",
                    [name, code, ownerId]
                );
                await c.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'owner')", [rows[0].id, ownerId]);
                return org(rows[0]);
            }, db);
        },
        getOrg: async (id) => org((await q("select * from organizations where id = $1", [id])).rows[0]),
        getOrgByCode: async (code) => org((await q("select * from organizations where code = $1", [code])).rows[0]),
        async setOrgCode(id, code) { await q("update organizations set code = $2 where id = $1", [id, code]); },
        // Memberships and invites go with the organization via ON DELETE CASCADE.
        async deleteOrg(id) { await q("delete from organizations where id = $1", [id]); },
        async listOrgsForUser(userId) {
            const { rows } = await q(
                `select o.*, m.role from organizations o join memberships m on m.org_id = o.id
                  where m.user_id = $1 order by o.name`, [userId]);
            return rows.map((r) => ({ ...org(r), role: r.role }));
        },

        async getMembership(orgId, userId) {
            const { rows } = await q(`${MEMBER_SELECT} where m.org_id = $1 and m.user_id = $2`, [orgId, userId]);
            return rows[0] ? member(rows[0]) : null;
        },
        async listMembers(orgId) {
            return (await q(`${MEMBER_SELECT} where m.org_id = $1 order by m.joined_at`, [orgId])).rows.map(member);
        },

        /**
         * Atomic against the member limit. The conditional UPDATE takes a row lock
         * on the organization, so concurrent joins queue behind each other and each
         * re-evaluates `member_count < limit` against the committed value.
         * Returns "added" | "full" | "exists" | "missing".
         */
        async tryAddMember({ orgId, userId, role, limit }) {
            return withTransaction(async (c) => {
                await c.query("savepoint seat");
                const seat = await c.query(
                    `update organizations set member_count = member_count + 1
                      where id = $1 and member_count < $2 returning id`, [orgId, limit]);
                if (!seat.rowCount) {
                    const exists = await c.query("select 1 from organizations where id = $1", [orgId]);
                    return exists.rowCount ? "full" : "missing";
                }
                const added = await c.query(
                    `insert into memberships (org_id, user_id, role) values ($1, $2, $3)
                     on conflict do nothing returning user_id`, [orgId, userId, role]);
                if (!added.rowCount) {
                    await c.query("rollback to savepoint seat"); // release the reserved seat
                    return "exists";
                }
                return "added";
            }, db);
        },
        async removeMember(orgId, userId) {
            return withTransaction(async (c) => {
                const gone = await c.query("delete from memberships where org_id = $1 and user_id = $2", [orgId, userId]);
                if (!gone.rowCount) return false;
                await c.query("update organizations set member_count = member_count - 1 where id = $1", [orgId]);
                return true;
            }, db);
        },
        async setRole(orgId, userId, role) {
            await q("update memberships set role = $3 where org_id = $1 and user_id = $2", [orgId, userId, role]);
        },

        async createInvite({ orgId, tokenHash, createdBy, expiresAt, maxUses }) {
            const { rows } = await q(
                `insert into invites (org_id, token_hash, created_by, expires_at, max_uses)
                 values ($1, $2, $3, $4, $5) returning *`, [orgId, tokenHash, createdBy, expiresAt, maxUses]);
            return invite(rows[0]);
        },
        async listInvites(orgId) {
            return (await q("select * from invites where org_id = $1 order by created_at desc", [orgId])).rows.map(invite);
        },
        getInviteByHash: async (tokenHash) => invite((await q("select * from invites where token_hash = $1", [tokenHash])).rows[0]),
        async revokeInvite(orgId, inviteId, now) {
            const r = await q("update invites set revoked_at = $3 where id = $2 and org_id = $1 and revoked_at is null", [orgId, inviteId, now]);
            return r.rowCount === 1;
        },
        // Single conditional UPDATE: claiming a use is atomic and cannot exceed max_uses.
        async consumeInvite(inviteId, now) {
            const r = await q(
                `update invites set uses = uses + 1
                  where id = $1 and revoked_at is null and expires_at > $2 and uses < max_uses`, [inviteId, now]);
            return r.rowCount === 1;
        },
        async releaseInvite(inviteId) {
            await q("update invites set uses = uses - 1 where id = $1 and uses > 0", [inviteId]);
        }
    };
}
