import assert from "node:assert/strict";
import { collabTest, rejectsWith } from "./collab-helpers.js";

const REPORT = {
    title: "Cursor jumps on reconnect", type: "functional", severity: "high",
    steps: "1. Open a file\n2. Kill the network\n3. Reconnect", expected: "Cursor stays put", actual: "Cursor resets to line 1",
    environment: "Chrome 126, macOS", codeRef: "frontend/src/app/App.jsx:640"
};

// ada leads, bob contributes, tess tests, cy views, dee is in the org with no grant, amy is an org admin.
async function world(ctx) {
    const { collab, makeOrg, promote } = ctx;
    const w = await makeOrg("Bug Lab", "owner", ["ada", "bob", "tess", "cyn", "dee", "amy", "eli"]);
    await promote(w.owner, w.org.id, w.amy);
    const project = await collab.createProject(w.owner, w.org.id, { name: "Engine rewrite", key: "ENG" });
    const grant = (user, role) => collab.addProjectMember(w.owner, w.org.id, project.id, { userId: user.userId, role });
    await grant(w.ada, "lead"); await grant(w.bob, "contributor"); await grant(w.tess, "tester"); await grant(w.cyn, "viewer"); await grant(w.eli, "contributor");
    return { ...w, project, orgId: w.org.id };
}
const report = (ctx, w, as = w.tess, extra = {}) => ctx.collab.reportBug(as, w.orgId, w.project.id, { ...REPORT, ...extra });

collabTest("the tester's power: testers, contributors and leads file bugs; viewers and outsiders cannot", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const first = await report(ctx, w, w.tess);
    assert.equal(first.key, "ENG-1");
    assert.equal(first.status, "open");
    assert.equal(first.priority, "medium");
    assert.deepEqual([first.reporter.name, first.resolver, first.milestone], [w.tess.username, null, null]);
    assert.equal((await report(ctx, w, w.bob)).key, "ENG-2");
    assert.equal((await report(ctx, w, w.ada)).key, "ENG-3");
    assert.equal((await report(ctx, w, w.amy)).key, "ENG-4"); // org admins are implicit leads

    await rejectsWith(report(ctx, w, w.cyn), 403);
    await rejectsWith(report(ctx, w, w.dee), 404);
    // Testers are not planners: priority and milestone are triage decisions.
    await rejectsWith(report(ctx, w, w.tess, { priority: "urgent" }), 403);
    await rejectsWith(report(ctx, w, w.bob, { milestoneId: null }), 403);
    assert.equal((await report(ctx, w, w.ada, { priority: "urgent" })).priority, "urgent");
    // A tester cannot plan or touch a milestone either.
    await rejectsWith(collab.createMilestone(w.tess, w.orgId, w.project.id, { title: "Not mine" }), 403);
});

collabTest("bug reports are validated", async (ctx) => {
    const w = await world(ctx);
    for (const bad of [
        { title: "abc" }, { title: "x".repeat(121) }, { title: 12345 }, { type: "cosmetic" }, { type: undefined }, { severity: "meh" },
        { steps: "" }, { steps: "   " }, { steps: "s".repeat(4001) }, { expected: "" }, { actual: ["x"] }, { actual: "a".repeat(2001) },
        { environment: "e".repeat(501) }, { codeRef: "c".repeat(301) }
    ]) await rejectsWith(report(ctx, w, w.tess, bad), 400);
    // Every documented type and severity is accepted.
    for (const type of ["functional", "ui", "performance", "security", "crash", "data", "other"]) await report(ctx, w, w.tess, { type });
    for (const severity of ["low", "medium", "high", "critical"]) await report(ctx, w, w.tess, { severity });
    // Hidden characters are stripped, optional fields may be omitted.
    const lean = await ctx.collab.reportBug(w.tess, w.orgId, w.project.id, { ...REPORT, environment: undefined, codeRef: undefined, steps: "a​b" });
    assert.equal(lean.steps, "ab");
    assert.equal(lean.environment, "");
});

collabTest("bugs are only visible to people with project access; lists filter and paginate", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const a = await report(ctx, w, w.tess, { type: "ui", severity: "low" });
    await report(ctx, w, w.bob, { type: "crash", severity: "critical" });
    await report(ctx, w, w.tess, { type: "data", severity: "high" });
    for (const reader of [w.cyn, w.bob, w.tess, w.ada, w.amy, w.owner]) assert.equal((await collab.listBugs(reader, w.orgId, w.project.id)).items.length, 3);
    assert.equal((await collab.getBug(w.cyn, w.orgId, w.project.id, a.id)).permissions.canEdit, false);

    // dee is in the organization but not on the project: nothing exists for them.
    await rejectsWith(collab.listBugs(w.dee, w.orgId, w.project.id), 404);
    await rejectsWith(collab.getBug(w.dee, w.orgId, w.project.id, a.id), 404);
    await rejectsWith(collab.listBugComments(w.dee, w.orgId, w.project.id, a.id), 404);
    await rejectsWith(collab.listBugHistory(w.dee, w.orgId, w.project.id, a.id), 404);
    await rejectsWith(collab.listAssignmentRequests(w.dee, w.orgId, w.project.id, a.id), 404);
    await rejectsWith(collab.listMentionable(w.dee, w.orgId, w.project.id), 404);

    const list = (q) => collab.listBugs(w.ada, w.orgId, w.project.id, q).then((r) => r.items.map((b) => b.type));
    assert.deepEqual(await list({ severity: "critical" }), ["crash"]);
    assert.deepEqual(await list({ type: "ui" }), ["ui"]);
    assert.equal((await list({ reporter: "me" })).length, 0);
    assert.equal((await collab.listBugs(w.tess, w.orgId, w.project.id, { reporter: "me" })).items.length, 2);
    await collab.changeBugStatus(w.ada, w.orgId, w.project.id, a.id, "closed");
    assert.equal((await list({})).length, 2, "default view is active bugs");
    assert.equal((await list({ status: "all" })).length, 3);
    assert.deepEqual(await list({ status: "closed" }), ["ui"]);
    for (const bad of [{ severity: "x" }, { type: "x" }, { status: "weird" }, { resolver: "someone" }, { reporter: "u-1" }, { milestone: "nope" }, { limit: "0" }, { cursor: "zzz" }]) {
        await rejectsWith(collab.listBugs(w.ada, w.orgId, w.project.id, bad), 400);
    }
    const seen = [];
    let cursor;
    do {
        const page = await collab.listBugs(w.ada, w.orgId, w.project.id, { status: "all", limit: 2, cursor });
        seen.push(...page.items.map((b) => b.id));
        cursor = page.nextCursor;
    } while (cursor);
    assert.equal(new Set(seen).size, 3);
});

collabTest("who may edit a bug", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    const edit = (as, input) => collab.updateBug(as, w.orgId, w.project.id, bug.id, input);

    assert.equal((await edit(w.tess, { title: "Cursor jumps after reconnect", severity: "critical" })).severity, "critical");
    await rejectsWith(edit(w.bob, { title: "Not my bug to edit" }), 403);
    await rejectsWith(edit(w.cyn, { title: "Viewers cannot edit" }), 403);
    await rejectsWith(edit(w.tess, { priority: "urgent" }), 403, "forbidden");        // triage fields are the lead's
    assert.equal((await edit(w.ada, { priority: "urgent", title: "Lead retitles this" })).priority, "urgent");
    assert.equal((await edit(w.ada, {})).title, "Lead retitles this");                  // empty edit is a no-op
    await rejectsWith(edit(w.ada, { severity: "catastrophic" }), 400);

    // Once triage begins the reporter hands over; leads still edit. Closed bugs are frozen.
    await collab.changeBugStatus(w.ada, w.orgId, w.project.id, bug.id, "triaged");
    await collab.changeBugStatus(w.ada, w.orgId, w.project.id, bug.id, "in_progress");
    await rejectsWith(edit(w.tess, { title: "Reporter edits mid-fix" }), 403);
    assert.equal((await edit(w.ada, { environment: "Firefox 130" })).environment, "Firefox 130");
    await collab.changeBugStatus(w.ada, w.orgId, w.project.id, bug.id, "resolved");
    await collab.changeBugStatus(w.ada, w.orgId, w.project.id, bug.id, "closed");
    await rejectsWith(edit(w.ada, { title: "Edit after close" }), 409, "bug_closed");
});

collabTest("the status workflow: valid moves, invalid moves, and who may make them", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    const move = (as, to) => collab.changeBugStatus(as, w.orgId, w.project.id, bug.id, to);
    const status = async () => (await collab.getBug(w.ada, w.orgId, w.project.id, bug.id)).status;

    // Only leads triage; nobody else, reporter included.
    await rejectsWith(move(w.tess, "triaged"), 403);
    await rejectsWith(move(w.bob, "triaged"), 403);
    await rejectsWith(move(w.cyn, "triaged"), 403);
    // Moves that the workflow does not contain are conflicts, even for a lead.
    await rejectsWith(move(w.ada, "resolved"), 409, "invalid_transition");
    await rejectsWith(move(w.ada, "in_progress"), 409, "invalid_transition");
    await rejectsWith(move(w.ada, "open"), 409, "invalid_transition");
    await rejectsWith(move(w.ada, "banana"), 400);
    await rejectsWith(collab.changeBugStatus(w.ada, w.orgId, w.project.id, bug.id, undefined), 400);
    assert.equal((await move(w.ada, "triaged")).status, "triaged");

    // Only the approved resolver (or a lead) works the bug; a bystander contributor cannot.
    await rejectsWith(move(w.bob, "in_progress"), 403);
    const req = await collab.requestAssignment(w.bob, w.orgId, w.project.id, bug.id, { message: "I know this code" });
    await collab.decideAssignment(w.ada, w.orgId, w.project.id, bug.id, req.id, "approve");
    assert.deepEqual((await collab.getBug(w.bob, w.orgId, w.project.id, bug.id)).permissions.transitions, ["in_progress"]);
    assert.equal((await move(w.bob, "in_progress")).status, "in_progress");
    await rejectsWith(move(w.eli, "resolved"), 403);
    await rejectsWith(move(w.bob, "triaged"), 403);           // sending it back is a lead decision
    await rejectsWith(move(w.bob, "closed"), 409, "invalid_transition");
    assert.equal((await move(w.bob, "resolved")).status, "resolved");

    // The reporter verifies the fix: close it, or reopen it. The resolver cannot close their own fix.
    await rejectsWith(move(w.bob, "closed"), 403);
    assert.equal((await move(w.tess, "reopened")).status, "reopened");
    await rejectsWith(move(w.tess, "in_progress"), 403);
    assert.equal((await move(w.bob, "in_progress")).status, "in_progress");
    await move(w.bob, "resolved");
    assert.equal((await move(w.tess, "closed")).status, "closed");
    assert.ok((await collab.getBug(w.ada, w.orgId, w.project.id, bug.id)).closedAt);
    assert.equal((await move(w.tess, "reopened")).status, "reopened");
    assert.equal(await status(), "reopened");
    assert.equal((await collab.getBug(w.ada, w.orgId, w.project.id, bug.id)).closedAt, null);
    assert.equal((await move(w.ada, "closed")).status, "closed"); // a lead may close anything not yet done

    // A viewer cannot act even on a bug they reported: reporter powers need a role that can comment.
    const mine = await report(ctx, w, w.eli);
    await collab.changeBugStatus(w.ada, w.orgId, w.project.id, mine.id, "triaged");
    await collab.changeBugStatus(w.ada, w.orgId, w.project.id, mine.id, "in_progress");
    await collab.changeBugStatus(w.ada, w.orgId, w.project.id, mine.id, "resolved");
    await collab.setProjectMemberRole(w.ada, w.orgId, w.project.id, w.eli.userId, "viewer");
    await rejectsWith(collab.changeBugStatus(w.eli, w.orgId, w.project.id, mine.id, "closed"), 403);
});

collabTest("assignment workflow: request, approve, the approver becomes the resolver, with label and name", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    const P = [w.orgId, w.project.id, bug.id];
    const request = (as, msg) => collab.requestAssignment(as, ...P, { message: msg });

    // Only people who can fix may ask: contributors and leads. Testers and viewers cannot; strangers do not exist.
    await rejectsWith(request(w.tess), 403);
    await rejectsWith(request(w.cyn), 403);
    await rejectsWith(request(w.dee), 404);
    const r1 = await request(w.bob, "Happy to take this");
    assert.equal(r1.status, "pending");
    assert.equal(r1.requester.name, w.bob.username);
    await rejectsWith(request(w.bob), 409, "request_pending");
    const r2 = await request(w.eli);
    assert.equal((await collab.listAssignmentRequests(w.cyn, ...P)).length, 2); // visible to everyone on the project

    // Only a lead decides. Not the requester, not another contributor, not the reporter.
    for (const intruder of [w.bob, w.eli, w.tess, w.cyn]) await rejectsWith(collab.decideAssignment(intruder, ...P, r1.id, "approve"), 403);
    await rejectsWith(collab.decideAssignment(w.dee, ...P, r1.id, "approve"), 404);
    await rejectsWith(collab.decideAssignment(w.ada, ...P, r1.id, "maybe"), 400);
    await rejectsWith(collab.decideAssignment(w.ada, ...P, "00000000-0000-4000-8000-000000000000", "approve"), 404);
    assert.equal((await collab.getBug(w.ada, ...P)).resolver, null);

    // An org admin approves: bob becomes the resolver, shown with his name on the bug.
    const decided = await collab.decideAssignment(w.amy, ...P, r1.id, "approve");
    assert.equal(decided.request.status, "approved");
    assert.deepEqual(decided.bug.resolver, { id: w.bob.userId, name: w.bob.username });
    assert.equal(decided.bug.key, "ENG-1");
    assert.equal((await collab.listBugs(w.cyn, w.orgId, w.project.id)).items[0].resolver.name, w.bob.username);
    assert.equal((await collab.listBugs(w.bob, w.orgId, w.project.id, { resolver: "me" })).items.length, 1);
    await rejectsWith(collab.decideAssignment(w.ada, ...P, r1.id, "approve"), 409, "request_decided");
    await rejectsWith(collab.decideAssignment(w.ada, ...P, r1.id, "reject"), 409, "request_decided");
    await rejectsWith(request(w.bob), 409, "already_resolver");

    // The decision tells the requester, in-app.
    const note = (await collab.listNotifications(w.bob)).items[0];
    assert.equal(note.type, "assignment_approved");
    assert.equal(note.bugKey, "ENG-1");
    assert.equal(note.actor, w.amy.username);
    assert.equal((await collab.listNotifications(w.eli)).items.length, 0);

    // Rejecting leaves the resolver alone and tells that requester.
    await collab.decideAssignment(w.ada, ...P, r2.id, "reject");
    assert.equal((await collab.getBug(w.ada, ...P)).resolver.name, w.bob.username);
    assert.equal((await collab.listNotifications(w.eli)).items[0].type, "assignment_rejected");
    // A rejected person may ask again.
    assert.equal((await request(w.eli, "Please reconsider")).status, "pending");

    // A lead can unassign; the resolver power goes with it.
    await collab.changeBugStatus(w.ada, ...P, "triaged");
    await collab.clearResolver(w.ada, ...P);
    assert.equal((await collab.getBug(w.ada, ...P)).resolver, null);
    await rejectsWith(collab.changeBugStatus(w.bob, ...P, "in_progress"), 403);
    await rejectsWith(collab.clearResolver(w.bob, ...P), 403);
});

collabTest("approval re-checks the requester, closed bugs take no requests, concurrent decisions have one winner", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    const P = [w.orgId, w.project.id, bug.id];

    // The requester was downgraded after asking: approving would make a viewer the resolver.
    const stale = await collab.requestAssignment(w.bob, ...P, {});
    await collab.setProjectMemberRole(w.ada, w.orgId, w.project.id, w.bob.userId, "viewer");
    await rejectsWith(collab.decideAssignment(w.ada, ...P, stale.id, "approve"), 409, "not_eligible");
    assert.equal((await collab.getBug(w.ada, ...P)).resolver, null);
    await collab.decideAssignment(w.ada, ...P, stale.id, "reject");

    // Two leads clicking approve at the same moment: exactly one decision lands.
    const req = await collab.requestAssignment(w.eli, ...P, {});
    const results = await Promise.allSettled([
        collab.decideAssignment(w.ada, ...P, req.id, "approve"), collab.decideAssignment(w.amy, ...P, req.id, "approve"),
        collab.decideAssignment(w.owner, ...P, req.id, "approve")
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    for (const r of results.filter((x) => x.status === "rejected")) assert.equal(r.reason.code, "request_decided");
    assert.equal((await collab.listNotifications(w.eli)).items.filter((n) => n.type === "assignment_approved").length, 1);

    // Closed bugs accept no new requests and no new approvals.
    await collab.changeBugStatus(w.ada, ...P, "closed");
    await rejectsWith(collab.requestAssignment(w.ada, ...P, {}), 409, "bug_closed");
});

collabTest("comments and @mentions: who can comment, who is notified, and nobody learns of bugs they cannot see", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    const P = [w.orgId, w.project.id, bug.id];
    const say = (as, body) => collab.addBugComment(as, ...P, { body });

    for (const as of [w.tess, w.bob, w.ada, w.amy]) assert.ok((await say(as, "Looking into it")).id);
    await rejectsWith(say(w.cyn, "Viewers only read"), 403);
    await rejectsWith(say(w.dee, "hello"), 404);
    await rejectsWith(say(w.bob, ""), 400);
    await rejectsWith(say(w.bob, "   "), 400);
    await rejectsWith(say(w.bob, "x".repeat(4001)), 400);
    await rejectsWith(collab.addBugComment(w.bob, ...P, { body: { $gt: "" } }), 400);

    // Mentions notify people who can open the project, once each, never yourself, case-insensitively.
    const c = await say(w.bob, `@${w.ada.username} please look, also @${w.ada.username} and @${w.cyn.username.toUpperCase()}, ping @${w.bob.username} (me)`);
    assert.deepEqual(c.mentioned.sort(), [w.ada.username, w.cyn.username].sort());
    const adaNotes = (await collab.listNotifications(w.ada)).items;
    assert.equal(adaNotes.length, 1);
    assert.equal(adaNotes[0].type, "mention");
    assert.equal(adaNotes[0].bugKey, "ENG-1");
    assert.equal(adaNotes[0].actor, w.bob.username);
    assert.equal((await collab.listNotifications(w.cyn)).items.length, 1);   // viewers can be mentioned: they can read the bug
    assert.equal((await collab.listNotifications(w.bob)).items.length, 0);   // not yourself

    // An org member with no access to the project is not notified: it would confirm the bug exists.
    const sneaky = await say(w.bob, `@${w.dee.username} what do you think?`);
    assert.deepEqual(sneaky.mentioned, []);
    assert.equal((await collab.listNotifications(w.dee)).items.length, 0);
    // Org admins can always be mentioned; unknown names and email-like text are ignored.
    assert.deepEqual((await say(w.bob, `cc @${w.amy.username} and @ghost_user, mail me@${w.ada.username}.com`)).mentioned, [w.amy.username]);

    // The mentionable list is exactly the people who can open the project.
    const names = (await collab.listMentionable(w.bob, w.orgId, w.project.id)).map((m) => m.username);
    for (const who of [w.owner, w.ada, w.bob, w.tess, w.cyn, w.amy, w.eli]) assert.ok(names.includes(who.username), who.username);
    assert.ok(!names.includes(w.dee.username));

    // Chronological, paginated.
    const bodies = [];
    let cursor;
    do {
        const page = await collab.listBugComments(w.cyn, ...P, { limit: 3, cursor });
        bodies.push(...page.items.map((i) => i.body));
        cursor = page.nextCursor;
    } while (cursor);
    assert.equal(bodies.length, 7);
    // Order is by time, then id: comments posted in the same millisecond have a stable but arbitrary order.
    assert.equal(bodies.filter((b) => b === "Looking into it").length, 4);
    assert.ok(bodies.some((b) => /please look/.test(b)));
});

collabTest("notifications belong to their owner, hide on lost access, and can be marked read", async (ctx) => {
    const { collab, orgs } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    const P = [w.orgId, w.project.id, bug.id];
    await collab.addBugComment(w.bob, ...P, { body: `@${w.ada.username} first` });
    await collab.addBugComment(w.bob, ...P, { body: `@${w.ada.username} second` });
    await collab.addBugComment(w.bob, ...P, { body: `@${w.eli.username} for you` });

    assert.deepEqual(await collab.unreadNotificationCount(w.ada), { unread: 2 });
    const [first, second] = (await collab.listNotifications(w.ada)).items;
    assert.equal(first.read, false);
    // Someone else's ids do nothing for you.
    assert.deepEqual(await collab.markNotificationsRead(w.eli, { ids: [first.id] }), { marked: 0 });
    assert.deepEqual(await collab.unreadNotificationCount(w.ada), { unread: 2 });
    assert.deepEqual(await collab.markNotificationsRead(w.ada, { ids: [first.id] }), { marked: 1 });
    assert.deepEqual(await collab.markNotificationsRead(w.ada, { ids: [first.id] }), { marked: 0 });
    assert.equal((await collab.listNotifications(w.ada, { unread: "true" })).items.length, 1);
    for (const bad of [{}, { ids: [] }, { ids: ["x"] }, { ids: "abc" }, { ids: Array(101).fill(second.id) }]) await rejectsWith(collab.markNotificationsRead(w.ada, bad), 400);
    assert.deepEqual(await collab.markNotificationsRead(w.ada, { all: true }), { marked: 1 });
    assert.deepEqual(await collab.unreadNotificationCount(w.ada), { unread: 0 });
    assert.equal((await collab.listNotifications(w.ada, { limit: 1 })).nextCursor !== null, true);

    // Lose access to the project and its notifications stop showing, even though the rows remain.
    assert.equal((await collab.listNotifications(w.eli)).items.length, 1);
    await collab.removeProjectMember(w.ada, w.orgId, w.project.id, w.eli.userId);
    assert.equal((await collab.listNotifications(w.eli)).items.length, 0);
    // Leaving the organization clears them for good, so rejoining does not bring them back.
    await collab.addProjectMember(w.ada, w.orgId, w.project.id, { userId: w.eli.userId, role: "contributor" });
    assert.equal((await collab.listNotifications(w.eli)).items.length, 1);
    await orgs.removeMember(w.owner, w.orgId, w.eli.userId);
    await collab.idle();
    await orgs.addMember(w.owner, w.orgId, w.eli.username);
    await collab.addProjectMember(w.ada, w.orgId, w.project.id, { userId: w.eli.userId, role: "contributor" });
    assert.equal((await collab.listNotifications(w.eli)).items.length, 0);
});

collabTest("bugs and their parts are scoped by project and organization", async (ctx) => {
    const { collab, makeOrg } = ctx;
    const w = await world(ctx);
    const other = await collab.createProject(w.owner, w.orgId, { name: "Second project", key: "TWO" });
    await collab.addProjectMember(w.owner, w.orgId, other.id, { userId: w.ada.userId, role: "lead" });
    const bug = await report(ctx, w, w.tess);
    const request = await collab.requestAssignment(w.bob, w.orgId, w.project.id, bug.id, {});
    const comment = await collab.addBugComment(w.bob, w.orgId, w.project.id, bug.id, { body: "mine" });
    void comment;

    // ada leads both projects, but a bug exists only under its own project.
    const wrong = [w.orgId, other.id, bug.id];
    await rejectsWith(collab.getBug(w.ada, ...wrong), 404);
    await rejectsWith(collab.updateBug(w.ada, ...wrong, { title: "Moved over?" }), 404);
    await rejectsWith(collab.changeBugStatus(w.ada, ...wrong, "triaged"), 404);
    await rejectsWith(collab.addBugComment(w.ada, ...wrong, { body: "smuggled" }), 404);
    await rejectsWith(collab.decideAssignment(w.ada, ...wrong, request.id, "approve"), 404);
    await rejectsWith(collab.requestAssignment(w.ada, ...wrong, {}), 404);
    await rejectsWith(collab.clearResolver(w.ada, ...wrong), 404);
    await rejectsWith(collab.getBug(w.ada, w.orgId, w.project.id, "not-a-uuid"), 404);
    // A request id only works under its own bug.
    const second = await report(ctx, w, w.tess, { title: "A second distinct bug" });
    await rejectsWith(collab.decideAssignment(w.ada, w.orgId, w.project.id, second.id, request.id, "approve"), 404);

    // Another organization's owner reaches nothing, by either path.
    const b = await makeOrg("Other Org", "boss");
    const theirs = await collab.createProject(b.owner, b.org.id, { name: "Their project", key: "THR" });
    const alien = await collab.reportBug(b.owner, b.org.id, theirs.id, REPORT);
    for (const [o, p] of [[w.orgId, w.project.id], [b.org.id, w.project.id]]) {
        await rejectsWith(collab.getBug(b.owner, o, p, bug.id), 404);
        await rejectsWith(collab.listBugs(b.owner, o, p), 404);
        await rejectsWith(collab.reportBug(b.owner, o, p, REPORT), 404);
        await rejectsWith(collab.addBugComment(b.owner, o, p, bug.id, { body: "x" }), 404);
        await rejectsWith(collab.decideAssignment(b.owner, o, p, bug.id, request.id, "approve"), 404);
        await rejectsWith(collab.listMentionable(b.owner, o, p), 404);
    }
    // Their own project with our ids: just not found. And our owner cannot touch theirs.
    await rejectsWith(collab.getBug(b.owner, b.org.id, theirs.id, bug.id), 404);
    await rejectsWith(collab.getBug(w.owner, b.org.id, theirs.id, alien.id), 404);
    assert.equal((await collab.getBug(b.owner, b.org.id, theirs.id, alien.id)).key, "THR-1");
    // Bug numbers are per project.
    assert.equal((await collab.reportBug(w.ada, w.orgId, other.id, REPORT)).key, "TWO-1");
});

collabTest("archived projects freeze bugs; reading still works", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    const P = [w.orgId, w.project.id, bug.id];
    const req = await collab.requestAssignment(w.bob, ...P, {});
    await collab.archiveProject(w.owner, w.orgId, w.project.id);

    await rejectsWith(report(ctx, w, w.tess), 409, "project_archived");
    await rejectsWith(collab.updateBug(w.ada, ...P, { title: "Edit while archived" }), 409, "project_archived");
    await rejectsWith(collab.changeBugStatus(w.ada, ...P, "triaged"), 409, "project_archived");
    await rejectsWith(collab.addBugComment(w.bob, ...P, { body: "late" }), 409, "project_archived");
    await rejectsWith(collab.requestAssignment(w.eli, ...P, {}), 409, "project_archived");
    await rejectsWith(collab.decideAssignment(w.ada, ...P, req.id, "approve"), 409, "project_archived");
    await rejectsWith(collab.clearResolver(w.ada, ...P), 409, "project_archived");
    assert.equal((await collab.getBug(w.cyn, ...P)).title, REPORT.title);
    assert.equal((await collab.listBugComments(w.cyn, ...P)).items.length, 0);
    await collab.unarchiveProject(w.owner, w.orgId, w.project.id);
    await collab.changeBugStatus(w.ada, ...P, "triaged");
});

collabTest("bugs link to milestones and drive their progress; deleting a milestone only unlinks", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const other = await collab.createProject(w.owner, w.orgId, { name: "Second project", key: "TWO" });
    const m = await collab.createMilestone(w.ada, w.orgId, w.project.id, { title: "Stabilise sync" });
    const foreign = await collab.createMilestone(w.owner, w.orgId, other.id, { title: "Elsewhere" });
    await collab.addTask(w.bob, w.orgId, w.project.id, m.id, { title: "Write the plan" });
    const progress = async () => (await collab.getMilestone(w.ada, w.orgId, w.project.id, m.id)).progress;

    const bug = await report(ctx, w, w.ada, { milestoneId: m.id });
    assert.equal(bug.milestone.title, "Stabilise sync");
    assert.deepEqual(await progress(), { total: 2, done: 0, percent: 0 });
    await rejectsWith(report(ctx, w, w.ada, { milestoneId: foreign.id }), 400, "bad_milestone");
    await rejectsWith(report(ctx, w, w.ada, { milestoneId: "nope" }), 400, "bad_milestone");
    await rejectsWith(collab.updateBug(w.ada, w.orgId, w.project.id, bug.id, { milestoneId: foreign.id }), 400, "bad_milestone");

    const P = [w.orgId, w.project.id, bug.id];
    await collab.changeBugStatus(w.ada, ...P, "triaged");
    await collab.changeBugStatus(w.ada, ...P, "in_progress");
    assert.equal((await progress()).done, 0);
    await collab.changeBugStatus(w.ada, ...P, "resolved");
    assert.deepEqual(await progress(), { total: 2, done: 1, percent: 50 });
    await collab.changeBugStatus(w.ada, ...P, "reopened");
    assert.equal((await progress()).done, 0);
    assert.equal((await collab.listBugs(w.ada, w.orgId, w.project.id, { milestone: m.id })).items.length, 1);

    // Unlink, relink, then delete the milestone: the bug survives, unlinked.
    assert.equal((await collab.updateBug(w.ada, ...P, { milestoneId: null })).milestone, null);
    assert.equal((await collab.updateBug(w.ada, ...P, { milestoneId: m.id })).milestone.id, m.id);
    await collab.deleteMilestone(w.ada, w.orgId, w.project.id, m.id);
    const survivor = await collab.getBug(w.ada, ...P);
    assert.equal(survivor.milestone, null);
    assert.equal(survivor.title, REPORT.title);
});

collabTest("each bug has its own history, written by the server with the session's actor", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    const other = await report(ctx, w, w.bob, { title: "A different bug entirely" });
    const P = [w.orgId, w.project.id, bug.id];
    await collab.changeBugStatus(w.ada, ...P, "triaged");
    const req = await collab.requestAssignment(w.bob, ...P, {});
    await collab.decideAssignment(w.ada, ...P, req.id, "approve");
    await collab.addBugComment(w.cyn.userId ? w.bob : w.bob, ...P, { body: `thanks @${w.tess.username}` });
    await collab.updateBug(w.ada, ...P, { priority: "high" });
    await collab.changeBugStatus(w.ada, w.orgId, w.project.id, other.id, "triaged");

    const { items } = await collab.listBugHistory(w.cyn, ...P, { limit: 50 });
    assert.deepEqual(items.map((e) => e.type).reverse(), [
        "bug.reported", "bug.status_changed", "bug.assignment_requested", "bug.assignment_approved", "bug.commented", "bug.updated"
    ]);
    assert.ok(items.every((e) => e.payload.bugId === bug.id && e.payload.bugNumber === 1));
    assert.deepEqual(items.find((e) => e.type === "bug.status_changed").payload.to, "triaged");
    assert.equal(items.find((e) => e.type === "bug.assignment_approved").payload.resolver, w.bob.username);
    assert.deepEqual(items.find((e) => e.type === "bug.commented").payload.mentioned, [w.tess.username]);
    assert.equal(items.at(-1).actorId, w.tess.userId);
    // The project history carries both bugs.
    const all = await collab.listProjectEvents(w.cyn, w.orgId, w.project.id, { limit: 100 });
    assert.ok(all.items.filter((e) => e.type === "bug.reported").length === 2);
    const page = await collab.listBugHistory(w.cyn, ...P, { limit: 2 });
    assert.equal(page.items.length, 2);
    assert.equal((await collab.listBugHistory(w.cyn, ...P, { limit: 2, before: page.nextCursor })).items.length, 2);
});

collabTest("a resolver who leaves the organization stops being the resolver", async (ctx) => {
    const { collab, orgs } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    const P = [w.orgId, w.project.id, bug.id];
    const approved = await collab.requestAssignment(w.bob, ...P, {});
    await collab.decideAssignment(w.ada, ...P, approved.id, "approve");
    await collab.requestAssignment(w.eli, ...P, {});
    await orgs.removeMember(w.owner, w.orgId, w.bob.userId);
    await orgs.removeMember(w.owner, w.orgId, w.eli.userId);
    await collab.idle();
    assert.equal((await collab.getBug(w.ada, ...P)).resolver, null);
    assert.deepEqual((await collab.listAssignmentRequests(w.ada, ...P)).filter((r) => r.status === "pending"), []);
});

collabTest("per-project bug and per-bug comment caps", async (ctx) => {
    const { collab } = ctx;
    const w = await world(ctx);
    const bug = await report(ctx, w, w.tess);
    await report(ctx, w, w.tess, { title: "A second distinct bug" });
    await rejectsWith(report(ctx, w, w.tess, { title: "A third distinct bug" }), 409, "bug_limit");
    await collab.addBugComment(w.bob, w.orgId, w.project.id, bug.id, { body: "one" });
    await collab.addBugComment(w.bob, w.orgId, w.project.id, bug.id, { body: "two" });
    await rejectsWith(collab.addBugComment(w.bob, w.orgId, w.project.id, bug.id, { body: "three" }), 409, "comment_limit");
}, { bugLimits: { bugs: 2, comments: 2 } });
