import mongoose from "mongoose";

const { Schema } = mongoose;

const orgSchema = new Schema({
    name: { type: String, required: true },
    code: { type: String, required: true, unique: true },
    ownerId: { type: String, required: true },
    // Denormalised counter: lets the member limit be enforced with one
    // conditional atomic update instead of a read-then-write race.
    memberCount: { type: Number, required: true, default: 1 }
}, { timestamps: true });

const membershipSchema = new Schema({
    orgId: { type: String, required: true },
    userId: { type: String, required: true },
    username: { type: String, required: true },
    role: { type: String, enum: ["owner", "admin", "member"], required: true }
}, { timestamps: { createdAt: "joinedAt", updatedAt: false } });
membershipSchema.index({ orgId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1 });

const inviteSchema = new Schema({
    orgId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    createdBy: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    maxUses: { type: Number, required: true },
    uses: { type: Number, default: 0 },
    revokedAt: { type: Date, default: null }
}, { timestamps: { createdAt: "createdAt", updatedAt: false } });

const Org = mongoose.models.CodemonOrg || mongoose.model("CodemonOrg", orgSchema, "organizations");
const Membership = mongoose.models.CodemonMembership || mongoose.model("CodemonMembership", membershipSchema, "memberships");
const Invite = mongoose.models.CodemonInvite || mongoose.model("CodemonInvite", inviteSchema, "invites");

const out = (doc) => {
    if (!doc) return null;
    const { _id, __v, ...rest } = doc.toObject ? doc.toObject() : doc;
    return { id: String(_id), ...rest };
};

export function createMongoRepository() {
    return {
        async createOrg({ name, ownerId, ownerName, code }) {
            const org = await Org.create({ name, code, ownerId, memberCount: 1 });
            try {
                await Membership.create({ orgId: String(org._id), userId: ownerId, username: ownerName, role: "owner" });
            } catch (error) {
                await Org.deleteOne({ _id: org._id });
                throw error;
            }
            return out(org);
        },
        getOrg: async (id) => out(await Org.findById(id).lean()),
        getOrgByCode: async (code) => out(await Org.findOne({ code }).lean()),
        async setOrgCode(id, code) { await Org.updateOne({ _id: id }, { code }); },
        async deleteOrg(id) {
            await Promise.all([
                Membership.deleteMany({ orgId: id }),
                Invite.deleteMany({ orgId: id })
            ]);
            await Org.deleteOne({ _id: id });
        },
        async listOrgsForUser(userId) {
            const memberships = await Membership.find({ userId }).lean();
            const orgs = await Org.find({ _id: { $in: memberships.map((m) => m.orgId) } }).lean();
            const roleByOrg = new Map(memberships.map((m) => [m.orgId, m.role]));
            return orgs.map((o) => ({ ...out(o), role: roleByOrg.get(String(o._id)) }));
        },

        async getMembership(orgId, userId) {
            const m = await Membership.findOne({ orgId, userId }).lean();
            return m ? { ...out(m) } : null;
        },
        async listMembers(orgId) {
            return (await Membership.find({ orgId }).lean()).map(out);
        },
        async tryAddMember({ orgId, userId, username, role, limit }) {
            if (await Membership.exists({ orgId, userId })) return "exists";
            // Reserve a seat atomically; the filter makes overshoot impossible.
            const reserved = await Org.findOneAndUpdate(
                { _id: orgId, memberCount: { $lt: limit } },
                { $inc: { memberCount: 1 } }
            );
            if (!reserved) return (await Org.exists({ _id: orgId })) ? "full" : "missing";
            try {
                await Membership.create({ orgId, userId, username, role });
                return "added";
            } catch (error) {
                await Org.updateOne({ _id: orgId }, { $inc: { memberCount: -1 } });
                if (error?.code === 11000) return "exists"; // lost a race with a concurrent join
                throw error;
            }
        },
        async removeMember(orgId, userId) {
            const removed = await Membership.findOneAndDelete({ orgId, userId });
            if (!removed) return false;
            await Org.updateOne({ _id: orgId }, { $inc: { memberCount: -1 } });
            return true;
        },
        async setRole(orgId, userId, role) { await Membership.updateOne({ orgId, userId }, { role }); },

        async createInvite(data) { return out(await Invite.create(data)); },
        async listInvites(orgId) { return (await Invite.find({ orgId }).sort({ createdAt: -1 }).lean()).map(out); },
        getInviteByHash: async (tokenHash) => out(await Invite.findOne({ tokenHash }).lean()),
        async revokeInvite(orgId, inviteId, now) {
            const res = await Invite.updateOne({ _id: inviteId, orgId, revokedAt: null }, { revokedAt: now });
            return res.modifiedCount === 1;
        },
        async consumeInvite(inviteId, now) {
            const res = await Invite.updateOne(
                {
                    _id: inviteId, revokedAt: null, expiresAt: { $gt: now },
                    $expr: { $lt: ["$uses", "$maxUses"] }
                },
                { $inc: { uses: 1 } }
            );
            return res.modifiedCount === 1;
        },
        async releaseInvite(inviteId) {
            await Invite.updateOne({ _id: inviteId, uses: { $gt: 0 } }, { $inc: { uses: -1 } });
        }
    };
}
