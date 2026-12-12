import assert from "node:assert/strict";
import { collabTest, rejectsWith } from "./collab-helpers.js";

// One org, one project; ada leads, bob contributes, cy views, dee is in the org with no grant.
async function world({ collab, makeOrg }) {
    const w = await makeOrg("Milestones", "owner", ["ada", "bob", "cy", "dee"]);
    const project = await collab.createProject(w.owner, w.org.id, { name: "Engine rewrite", key: "ENG" });
    await collab.addProjectMember(w.owner, w.org.id, project.id, { userId: w.ada.userId, role: "lead" });
    await collab.addProjectMember(w.owner, w.org.id, project.id, { userId: w.bob.userId, role: "contributor" });
    await collab.addProjectMember(w.owner, w.org.id, project.id, { userId: w.cy.userId, role: "viewer" });
    return { ...w, project, orgId: w.org.id };
}

collabTest("leads plan milestones; contributors, viewers and outsiders cannot", async (ctx) => {
    const { collab } = ctx;
    const { orgId, project, owner, ada, bob, cy, dee } = await world(ctx);

    const m = await collab.createMilestone(ada, orgId, project.id, { title: "  Alpha   release ", description: "First cut", dueDate: "2026-03-14" });
    assert.equal(m.title, "Alpha release");
    assert.equal(m.dueDate, "2026-03-14");
    assert.equal(m.status, "open");
    assert.deepEqual(m.progress, { total: 0, done: 0, percent: 0 });
    // Org admins are implicit leads.
    await collab.createMilestone(owner, orgId, project.id, { title: "Owner milestone" });

    for (const user of [bob, cy]) {
        await rejectsWith(collab.createMilestone(user, orgId, project.id, { title: "Not allowed" }), 403);
        await rejectsWith(collab.updateMilestone(user, orgId, project.id, m.id, { title: "Renamed" }), 403);
        await rejectsWith(collab.closeMilestone(user, orgId, project.id, m.id), 403);
        await rejectsWith(collab.deleteMilestone(user, orgId, project.id, m.id), 403);
    }
    // Everyone with project access can read.
    for (const user of [bob, cy]) assert.equal((await collab.listMilestones(user, orgId, project.id)).items.length, 2);
    // No grant means the project, and so its milestones, do not exist for them.
    await rejectsWith(collab.listMilestones(dee, orgId, project.id), 404);
    await rejectsWith(collab.getMilestone(dee, orgId, project.id, m.id), 404);
    await rejectsWith(collab.createMilestone(dee, orgId, project.id, { title: "Sneaky" }), 404);
});

collabTest("milestone input is validated", async (ctx) => {
    const { collab } = ctx;
    const { orgId, project, ada } = await world(ctx);
    for (const bad of [
        {}, { title: "ab" }, { title: "x".repeat(81) }, { title: 12345 }, { title: ["Valid title"] },
        { title: "Fine title", dueDate: "2026-02-30" }, { title: "Fine title", dueDate: "tomorrow" }, { title: "Fine title", dueDate: 20260314 },
        { title: "Fine title", dueDate: "1999-12-31" }, { title: "Fine title", dueDate: "2026-3-4" },
        { title: "Fine title", description: "y".repeat(2001) }
    ]) await rejectsWith(collab.createMilestone(ada, orgId, project.id, bad), 400);
    const ok = await collab.createMilestone(ada, orgId, project.id, { title: "Clean one", description: "a​b", dueDate: "2028-02-29" });
    assert.equal(ok.description, "ab");
    assert.equal(ok.dueDate, "2028-02-29");
    // A due date can be cleared with null and left alone by omission.
    assert.equal((await collab.updateMilestone(ada, orgId, project.id, ok.id, { title: "Renamed one" })).dueDate, "2028-02-29");
    assert.equal((await collab.updateMilestone(ada, orgId, project.id, ok.id, { dueDate: null })).dueDate, null);
    await rejectsWith(collab.updateMilestone(ada, orgId, project.id, ok.id, { dueDate: "nope" }), 400);
});

collabTest("progress is computed from the checklist", async (ctx) => {
    const { collab } = ctx;
    const { orgId, project, ada, bob } = await world(ctx);
    const m = await collab.createMilestone(ada, orgId, project.id, { title: "Compute me" });
    const a = await collab.addTask(bob, orgId, project.id, m.id, { title: "Design" });
    const b = await collab.addTask(bob, orgId, project.id, m.id, { title: "Build" });
    await collab.addTask(ada, orgId, project.id, m.id, { title: "Ship" });
    const progress = async () => (await collab.getMilestone(ada, orgId, project.id, m.id)).progress;

    assert.deepEqual(await progress(), { total: 3, done: 0, percent: 0 });
    await collab.updateTask(bob, orgId, project.id, m.id, a.id, { done: true });
    assert.deepEqual(await progress(), { total: 3, done: 1, percent: 33 });
    await collab.updateTask(bob, orgId, project.id, m.id, b.id, { done: true });
    assert.equal((await progress()).percent, 66);
    // Toggling back down, renaming and no-op updates behave.
    await collab.updateTask(bob, orgId, project.id, m.id, b.id, { done: false });
    assert.equal((await progress()).done, 1);
    assert.equal((await collab.updateTask(bob, orgId, project.id, m.id, a.id, { title: "Design v2" })).done, true);
    await collab.deleteTask(bob, orgId, project.id, m.id, a.id);
    assert.deepEqual(await progress(), { total: 2, done: 0, percent: 0 });
    // The list agrees with the detail.
    assert.deepEqual((await collab.listMilestones(ada, orgId, project.id)).items[0].progress, await progress());
    await rejectsWith(collab.updateTask(bob, orgId, project.id, m.id, b.id, { done: "yes" }), 400);
    await rejectsWith(collab.addTask(bob, orgId, project.id, m.id, { title: "   " }), 400);
});

collabTest("checklists: contributors edit, viewers read, closed milestones are frozen", async (ctx) => {
    const { collab } = ctx;
    const { orgId, project, ada, bob, cy } = await world(ctx);
    const m = await collab.createMilestone(ada, orgId, project.id, { title: "Checklist rules" });
    const t = await collab.addTask(bob, orgId, project.id, m.id, { title: "Write tests" });

    await rejectsWith(collab.addTask(cy, orgId, project.id, m.id, { title: "Viewer task" }), 403);
    await rejectsWith(collab.updateTask(cy, orgId, project.id, m.id, t.id, { done: true }), 403);
    await rejectsWith(collab.deleteTask(cy, orgId, project.id, m.id, t.id), 403);
    assert.equal((await collab.listTasks(cy, orgId, project.id, m.id)).length, 1);

    await collab.closeMilestone(ada, orgId, project.id, m.id);
    await rejectsWith(collab.addTask(bob, orgId, project.id, m.id, { title: "Late" }), 409, "milestone_closed");
    await rejectsWith(collab.updateTask(bob, orgId, project.id, m.id, t.id, { done: true }), 409, "milestone_closed");
    await rejectsWith(collab.deleteTask(ada, orgId, project.id, m.id, t.id), 409, "milestone_closed");
    // Closing twice is a no-op; reading still works; reopening unfreezes.
    assert.equal((await collab.closeMilestone(ada, orgId, project.id, m.id)).status, "closed");
    assert.ok((await collab.getMilestone(cy, orgId, project.id, m.id)).closedAt);
    assert.equal((await collab.reopenMilestone(ada, orgId, project.id, m.id)).status, "open");
    await collab.updateTask(bob, orgId, project.id, m.id, t.id, { done: true });

    assert.equal((await collab.listMilestones(ada, orgId, project.id, { status: "closed" })).items.length, 0);
    await collab.closeMilestone(ada, orgId, project.id, m.id);
    assert.equal((await collab.listMilestones(ada, orgId, project.id, { status: "closed" })).items.length, 1);
    assert.equal((await collab.listMilestones(ada, orgId, project.id, { status: "open" })).items.length, 0);
    await rejectsWith(collab.listMilestones(ada, orgId, project.id, { status: "weird" }), 400);
});

collabTest("an archived project freezes its milestones", async (ctx) => {
    const { collab } = ctx;
    const { orgId, project, owner, ada, bob } = await world(ctx);
    const m = await collab.createMilestone(ada, orgId, project.id, { title: "Before archive" });
    const t = await collab.addTask(bob, orgId, project.id, m.id, { title: "Task one" });
    await collab.archiveProject(owner, orgId, project.id);

    await rejectsWith(collab.createMilestone(ada, orgId, project.id, { title: "After archive" }), 409, "project_archived");
    await rejectsWith(collab.updateMilestone(ada, orgId, project.id, m.id, { title: "Renamed" }), 409, "project_archived");
    await rejectsWith(collab.closeMilestone(ada, orgId, project.id, m.id), 409, "project_archived");
    await rejectsWith(collab.deleteMilestone(ada, orgId, project.id, m.id), 409, "project_archived");
    await rejectsWith(collab.addTask(bob, orgId, project.id, m.id, { title: "More" }), 409, "project_archived");
    await rejectsWith(collab.updateTask(bob, orgId, project.id, m.id, t.id, { done: true }), 409, "project_archived");
    assert.equal((await collab.getMilestone(bob, orgId, project.id, m.id)).title, "Before archive");
    await collab.unarchiveProject(owner, orgId, project.id);
    await collab.updateTask(bob, orgId, project.id, m.id, t.id, { done: true });
});

collabTest("overdue is derived from the due date and status", async (ctx) => {
    const { collab, clock } = ctx;
    const { orgId, project, ada } = await world(ctx);
    clock.t = new Date("2026-06-15T12:00:00Z");
    const past = await collab.createMilestone(ada, orgId, project.id, { title: "In the past", dueDate: "2026-06-14" });
    const todayM = await collab.createMilestone(ada, orgId, project.id, { title: "Due today", dueDate: "2026-06-15" });
    const none = await collab.createMilestone(ada, orgId, project.id, { title: "No date at all" });
    const overdue = async (m) => (await collab.getMilestone(ada, orgId, project.id, m.id)).overdue;
    assert.equal(await overdue(past), true);
    assert.equal(await overdue(todayM), false);
    assert.equal(await overdue(none), false);
    await collab.closeMilestone(ada, orgId, project.id, past.id);
    assert.equal(await overdue(past), false);
});

collabTest("milestones and tasks are scoped by project and organization", async (ctx) => {
    const { collab, makeOrg } = ctx;
    const { orgId, project, owner, ada, bob } = await world(ctx);
    const other = await collab.createProject(owner, orgId, { name: "Second project", key: "TWO" });
    await collab.addProjectMember(owner, orgId, other.id, { userId: ada.userId, role: "lead" });
    const m1 = await collab.createMilestone(ada, orgId, project.id, { title: "In project one" });
    const m2 = await collab.createMilestone(ada, orgId, project.id, { title: "Also project one" });
    const t = await collab.addTask(bob, orgId, project.id, m1.id, { title: "Belongs to m1" });

    // ada leads both projects, yet a milestone only exists under its own project.
    await rejectsWith(collab.getMilestone(ada, orgId, other.id, m1.id), 404);
    await rejectsWith(collab.updateMilestone(ada, orgId, other.id, m1.id, { title: "Moved?" }), 404);
    await rejectsWith(collab.deleteMilestone(ada, orgId, other.id, m1.id), 404);
    await rejectsWith(collab.addTask(ada, orgId, other.id, m1.id, { title: "Smuggled" }), 404);
    await rejectsWith(collab.listTasks(ada, orgId, other.id, m1.id), 404);
    // A task id only exists under its own milestone.
    await rejectsWith(collab.updateTask(ada, orgId, project.id, m2.id, t.id, { done: true }), 404);
    await rejectsWith(collab.deleteTask(ada, orgId, project.id, m2.id, t.id), 404);
    assert.equal((await collab.listTasks(ada, orgId, project.id, m1.id))[0].done, false);

    // Another organization, owner included, reaches nothing by either path.
    const b = await makeOrg("Other Org", "boss");
    const theirs = await collab.createProject(b.owner, b.org.id, { name: "Their project", key: "THR" });
    for (const [o, p] of [[orgId, project.id], [b.org.id, project.id], [b.org.id, theirs.id], [orgId, theirs.id]]) {
        if (o === b.org.id && p === theirs.id) continue; // their own project, their own org: allowed
        await rejectsWith(collab.getMilestone(b.owner, o, p, m1.id), 404);
        await rejectsWith(collab.createMilestone(b.owner, o, p, { title: "Planted" }), 404);
        await rejectsWith(collab.updateTask(b.owner, o, p, m1.id, t.id, { done: true }), 404);
    }
    // A milestone id from org A used inside org B's own project is just not found.
    await rejectsWith(collab.getMilestone(b.owner, b.org.id, theirs.id, m1.id), 404);
    await rejectsWith(collab.deleteMilestone(b.owner, b.org.id, theirs.id, m1.id), 404);
});

collabTest("milestone lists paginate, caps hold, deleting cascades, history is recorded", async (ctx) => {
    const { collab } = ctx;
    const { orgId, project, ada, bob } = await world(ctx);
    const ids = [];
    for (let i = 0; i < 5; i += 1) ids.push((await collab.createMilestone(ada, orgId, project.id, { title: `Milestone ${i}` })).id);
    const seen = [];
    let cursor;
    do {
        const page = await collab.listMilestones(ada, orgId, project.id, { limit: 2, cursor });
        seen.push(...page.items.map((i) => i.id));
        cursor = page.nextCursor;
    } while (cursor);
    assert.equal(new Set(seen).size, 5);

    const m = await collab.createMilestone(ada, orgId, project.id, { title: "To be deleted", dueDate: "2026-09-01" });
    await collab.addTask(bob, orgId, project.id, m.id, { title: "Doomed task" });
    await collab.deleteMilestone(ada, orgId, project.id, m.id);
    await rejectsWith(collab.getMilestone(ada, orgId, project.id, m.id), 404);
    await rejectsWith(collab.listTasks(ada, orgId, project.id, m.id), 404);

    const { items } = await collab.listProjectEvents(ada, orgId, project.id, { limit: 100 });
    const types = items.map((e) => e.type);
    for (const t of ["milestone.created", "task.added", "milestone.deleted"]) assert.ok(types.includes(t), t);
    const created = items.find((e) => e.type === "milestone.created" && e.payload.milestoneTitle === "To be deleted");
    assert.equal(created.payload.milestoneId, m.id);
    assert.equal(created.payload.dueDate, "2026-09-01");
    assert.equal(created.actorId, ada.userId);
});

collabTest("per-project milestone and per-milestone task caps", async (ctx) => {
    const { collab } = ctx;
    const { orgId, project, ada } = await world(ctx);
    const m = await collab.createMilestone(ada, orgId, project.id, { title: "First one" });
    await collab.createMilestone(ada, orgId, project.id, { title: "Second one" });
    await rejectsWith(collab.createMilestone(ada, orgId, project.id, { title: "Third one" }), 409, "milestone_limit");
    await collab.addTask(ada, orgId, project.id, m.id, { title: "One" });
    await rejectsWith(collab.addTask(ada, orgId, project.id, m.id, { title: "Two" }), 409, "task_limit");
}, { milestoneLimits: { milestones: 2, tasks: 1 } });
