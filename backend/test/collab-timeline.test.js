import assert from "node:assert/strict";
import { collabTest, rejectsWith } from "./collab-helpers.js";

async function seed({ collab, makeOrg }) {
    const { org, owner, ada, bob } = await makeOrg("Timeline Lab", "owner", ["ada", "bob"]);
    const project = await collab.createProject(owner, org.id, { name: "Timeline project", key: "TLP" });
    await collab.addProjectMember(owner, org.id, project.id, { userId: ada.userId, role: "contributor" });
    await collab.addProjectMember(owner, org.id, project.id, { userId: bob.userId, role: "tester" });
    const ms = await collab.createMilestone(owner, org.id, project.id, { title: "Beta", dueDate: "2030-01-01" });
    await collab.addTask(ada, org.id, project.id, ms.id, { title: "Write docs" });
    await collab.reportBug(bob, org.id, project.id, { title: "Crash on save", type: "crash", severity: "high", steps: "Save", expected: "Saved", actual: "Crash" });
    return { org, owner, ada, bob, project };
}

collabTest("timeline filters by category and person and pages without gaps", async (t) => {
    const { collab } = t;
    const { org, owner, ada, bob, project } = await seed(t);
    const all = await collab.listProjectEvents(owner, org.id, project.id, { limit: 100 });
    const types = all.items.map((e) => e.type);
    assert.ok(types.includes("project.created") && types.includes("milestone.created") && types.includes("task.added") && types.includes("bug.reported"));

    const bugs = await collab.listProjectEvents(owner, org.id, project.id, { category: "bugs" });
    assert.ok(bugs.items.length > 0 && bugs.items.every((e) => e.type.startsWith("bug.")));
    const ms = await collab.listProjectEvents(owner, org.id, project.id, { category: "milestones" });
    assert.ok(ms.items.every((e) => /^(milestone|task)\./.test(e.type)) && ms.items.length >= 2);
    const people = await collab.listProjectEvents(owner, org.id, project.id, { category: "people" });
    assert.ok(people.items.every((e) => /^(member|team)\./.test(e.type)) && people.items.length >= 2);

    const byBob = await collab.listProjectEvents(owner, org.id, project.id, { actorId: bob.userId });
    assert.ok(byBob.items.length > 0 && byBob.items.every((e) => e.actorId === bob.userId));
    const both = await collab.listProjectEvents(owner, org.id, project.id, { actorId: ada.userId, category: "bugs" });
    assert.equal(both.items.length, 0);

    // Paging with a filter yields every matching row exactly once.
    const seen = [];
    let cursor;
    do {
        const page = await collab.listProjectEvents(owner, org.id, project.id, { category: "people", limit: 1, before: cursor });
        seen.push(...page.items.map((e) => e.id));
        cursor = page.nextCursor ?? undefined;
    } while (cursor);
    assert.deepEqual(seen, people.items.map((e) => e.id));
});

collabTest("timeline date range is inclusive of both days in UTC and validated", async (t) => {
    const { collab } = t;
    const { org, owner, project } = await seed(t);
    const today = new Date().toISOString().slice(0, 10);
    const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const inRange = await collab.listProjectEvents(owner, org.id, project.id, { from: today, to: today, limit: 100 });
    assert.ok(inRange.items.length > 0);
    assert.equal((await collab.listProjectEvents(owner, org.id, project.id, { from: day(1) })).items.length, 0);
    assert.equal((await collab.listProjectEvents(owner, org.id, project.id, { to: day(-1) })).items.length, 0);
    await rejectsWith(collab.listProjectEvents(owner, org.id, project.id, { from: "yesterday" }), 400);
    await rejectsWith(collab.listProjectEvents(owner, org.id, project.id, { from: day(2), to: day(1) }), 400, "bad_filter");
    await rejectsWith(collab.listProjectEvents(owner, org.id, project.id, { category: "everything" }), 400, "bad_filter");
});

collabTest("timeline stays private: strangers and non-participants cannot read it, filters do not bypass access", async (t) => {
    const { collab, register } = t;
    const { org, project, ada } = await seed(t);
    const eve = await register("eve");
    await rejectsWith(collab.listProjectEvents(eve, org.id, project.id, { category: "bugs" }), 404);
    // A plain org member who was never added sees nothing of the project.
    const { org: org2, owner: o2, ada: member } = await t.makeOrg("Other Lab", "owner2", ["mia"]).then((r) => ({ ...r, ada: r.mia }));
    const p2 = await collab.createProject(o2, org2.id, { name: "Hidden project", key: "HID" });
    await rejectsWith(collab.listProjectEvents(member, org2.id, p2.id, {}), 404);
    // Another org's project id through our org id is not found either.
    await rejectsWith(collab.listProjectEvents(ada, org.id, p2.id, {}), 404);
});
