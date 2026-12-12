import assert from "node:assert/strict";
import { backendTest as test, rejects } from "./helpers.js";

async function orgWith(ctx, ownerName = "owner") {
    const owner = await ctx.register(ownerName);
    const org = await ctx.service.createOrg(owner, "Systems Lab");
    return { owner, org };
}

test("creator becomes owner and sees the join code", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    assert.equal(org.role, "owner");
    const detail = await ctx.service.getOrg(owner, org.id);
    assert.match(detail.code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
});

test("org name is validated", async (setup) => {
    const ctx = await setup();
    await rejects(ctx.service.createOrg(await ctx.register("a"), "x"), 400);
    await rejects(ctx.service.createOrg(await ctx.register("a"), "<script>"), 400);
});

test("join by code adds a plain member who cannot see the code", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    const { code } = await ctx.service.getOrg(owner, org.id);
    const bob = await ctx.register("bob");
    const joined = await ctx.service.joinByCode(bob, code.toLowerCase().replace("-", " "));
    assert.equal(joined.role, "member");
    assert.equal((await ctx.service.getOrg(bob, org.id)).code, undefined);
});

test("join by code rejects unknown and malformed codes identically", async (setup) => {
    const ctx = await setup();
    await orgWith(ctx);
    const e1 = await rejects(ctx.service.joinByCode(await ctx.register("a"), "AAAAA-AAAAA"), 404);
    const e2 = await rejects(ctx.service.joinByCode(await ctx.register("a"), "nope"), 404);
    assert.equal(e1.message, e2.message);
});

test("rotating the code invalidates the old one", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    const { code: old } = await ctx.service.getOrg(owner, org.id);
    await ctx.service.rotateCode(owner, org.id);
    await rejects(ctx.service.joinByCode(await ctx.register("bob"), old), 404);
});

test("member limit is enforced and configurable", async (setup) => {
    const ctx = await setup({ memberLimit: 3 });
    const { owner, org } = await orgWith(ctx);
    const { code } = await ctx.service.getOrg(owner, org.id);
    await ctx.service.joinByCode(await ctx.register("b"), code);
    await ctx.service.joinByCode(await ctx.register("c"), code);
    const err = await rejects(ctx.service.joinByCode(await ctx.register("d"), code), 409);
    assert.equal(err.code, "org_full");
});

test("default limit is 50 and concurrent joins cannot overshoot it", async (setup) => {
    const ctx = await setup();
    assert.equal(ctx.service.memberLimit, 50);
    const small = await setup({ memberLimit: 5 });
    const { owner, org } = await orgWith(small);
    const { code } = await small.service.getOrg(owner, org.id);
    const results = await Promise.allSettled(
        Array.from({ length: 20 }, async (_, i) => small.service.joinByCode(await small.register(`u${i}`), code))
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 4);
    assert.equal((await small.repo.getOrg(org.id)).memberCount, 5);
});

test("joining twice is a conflict", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    const { code } = await ctx.service.getOrg(owner, org.id);
    const bob = await ctx.register("bob");
    await ctx.service.joinByCode(bob, code);
    await rejects(ctx.service.joinByCode(bob, code), 409);
});

test("invite: single use, then exhausted", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    const invite = await ctx.service.createInvite(owner, org.id);
    await ctx.service.joinByInvite(await ctx.register("bob"), invite.token);
    await rejects(ctx.service.joinByInvite(await ctx.register("carol"), invite.token), 404);
});

test("invite: expires", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    const invite = await ctx.service.createInvite(owner, org.id, { ttlHours: 1 });
    ctx.clock.t = new Date(ctx.clock.t.getTime() + 2 * 3_600_000);
    await rejects(ctx.service.joinByInvite(await ctx.register("bob"), invite.token), 404);
});

test("invite: revocation takes effect immediately", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    const invite = await ctx.service.createInvite(owner, org.id, { maxUses: 5 });
    await ctx.service.revokeInvite(owner, org.id, invite.id);
    await rejects(ctx.service.joinByInvite(await ctx.register("bob"), invite.token), 404);
    assert.equal((await ctx.service.listInvites(owner, org.id))[0].status, "revoked");
});

test("invite: token is stored hashed and a failed join refunds the use", async (setup) => {
    const ctx = await setup({ memberLimit: 1 });
    const { owner, org } = await orgWith(ctx);
    const invite = await ctx.service.createInvite(owner, org.id, { maxUses: 2 });
    const stored = await ctx.repo.listInvites(org.id);
    assert.ok(!JSON.stringify(stored).includes(invite.token));
    await rejects(ctx.service.joinByInvite(await ctx.register("bob"), invite.token), 409);
    assert.equal((await ctx.repo.listInvites(org.id))[0].uses, 0);
});

test("invite: bounds are validated and members cannot create invites", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    await rejects(ctx.service.createInvite(owner, org.id, { ttlHours: 24 * 365 }), 400);
    await rejects(ctx.service.createInvite(owner, org.id, { maxUses: 0 }), 400);
    const { code } = await ctx.service.getOrg(owner, org.id);
    const bob = await ctx.register("bob");
    await ctx.service.joinByCode(bob, code);
    await rejects(ctx.service.createInvite(bob, org.id), 403);
});

test("admin can add a member by username", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    const bob = await ctx.register("bob");
    await ctx.service.addMember(owner, org.id, bob.username);
    await rejects(ctx.service.addMember(owner, org.id, "ghost"), 404);
});

test("promotion gives a member admin powers; only the owner can demote", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    const { code } = await ctx.service.getOrg(owner, org.id);
    const bob = await ctx.register("bob"), carol = await ctx.register("carol"), dave = await ctx.register("dave");
    for (const u of [bob, carol, dave]) await ctx.service.joinByCode(u, code);

    await rejects(ctx.service.setRole(carol, org.id, dave.userId, "admin"), 403);
    await ctx.service.setRole(owner, org.id, bob.userId, "admin");

    // bob now shares admin powers
    await ctx.service.createInvite(bob, org.id);
    await ctx.service.setRole(bob, org.id, carol.userId, "admin");
    await ctx.service.removeMember(bob, org.id, dave.userId);

    // admins cannot touch peers or the owner, nor demote
    await rejects(ctx.service.removeMember(bob, org.id, carol.userId), 403);
    await rejects(ctx.service.removeMember(bob, org.id, owner.userId), 403);
    await rejects(ctx.service.setRole(bob, org.id, carol.userId, "member"), 403);
    await rejects(ctx.service.deleteOrg(bob, org.id), 403);

    await ctx.service.setRole(owner, org.id, bob.userId, "member");
    assert.equal((await ctx.repo.getMembership(org.id, bob.userId)).role, "member");
});

test("removal frees a seat and emits an eviction event", async (setup) => {
    const ctx = await setup({ memberLimit: 2 });
    const { owner, org } = await orgWith(ctx);
    const events = [];
    ctx.service.events.on("member-removed", (e) => events.push(e));
    const { code } = await ctx.service.getOrg(owner, org.id);
    const bob = await ctx.register("bob");
    await ctx.service.joinByCode(bob, code);
    await rejects(ctx.service.joinByCode(await ctx.register("c"), code), 409);
    await ctx.service.removeMember(owner, org.id, bob.userId);
    assert.deepEqual(events, [{ orgId: org.id, userId: bob.userId }]);
    assert.equal(await ctx.service.canCollaborate(bob.userId, org.id), false);
    await ctx.service.joinByCode(await ctx.register("c"), code);
});

test("owner cannot leave; members can", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    const { code } = await ctx.service.getOrg(owner, org.id);
    const bob = await ctx.register("bob");
    await ctx.service.joinByCode(bob, code);
    await ctx.service.leave(bob, org.id);
    await rejects(ctx.service.leave(owner, org.id), 403);
});

test("non-members get 404 and cannot see the org", async (setup) => {
    const ctx = await setup();
    const { org } = await orgWith(ctx);
    const stranger = await ctx.register("stranger");
    await rejects(ctx.service.getOrg(stranger, org.id), 404);
    await rejects(ctx.service.listMembers(stranger, org.id), 404);
});

test("deleting the org removes memberships and invites and emits an event", async (setup) => {
    const ctx = await setup();
    const { owner, org } = await orgWith(ctx);
    let deleted = null;
    ctx.service.events.on("org-deleted", (e) => { deleted = e; });
    const invite = await ctx.service.createInvite(owner, org.id);
    await ctx.service.deleteOrg(owner, org.id);
    assert.deepEqual(deleted, { orgId: org.id });
    assert.equal(await ctx.service.canCollaborate(owner.userId, org.id), false);
    await rejects(ctx.service.joinByInvite(await ctx.register("bob"), invite.token), 404);
});
