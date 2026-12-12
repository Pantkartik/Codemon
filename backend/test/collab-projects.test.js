import assert from "node:assert/strict";
import { collabTest, rejectsWith } from "./collab-helpers.js";

collabTest("admins create projects; creator becomes lead; keys are unique per organization", async ({ collab, makeOrg, orgs, register, promote }) => {
    const { org, owner, ada, bob } = await makeOrg("Compilers Club", "owner", ["ada", "bob"]);
    await promote(owner, org.id, ada);

    const project = await collab.createProject(ada, org.id, { name: "  Parser   rewrite ", key: "prs", description: "Hand-written parser" });
    assert.equal(project.name, "Parser rewrite");
    assert.equal(project.key, "PRS");
    assert.equal(project.myRole, "lead");
    assert.equal(project.status, "active");

    const members = await collab.listProjectMembers(ada, org.id, project.id);
    assert.deepEqual(members.map((m) => [m.userId, m.role]), [[ada.userId, "lead"]]);

    await rejectsWith(collab.createProject(owner, org.id, { name: "Another one", key: "PRS" }), 409, "project_key_exists");
    // The same key is fine in a different organization.
    const other = await makeOrg("Other Club", "owner2");
    await collab.createProject(other.owner, other.org.id, { name: "Another one", key: "PRS" });

    // Plain members cannot create projects.
    await rejectsWith(collab.createProject(bob, org.id, { name: "Nope nope", key: "NOP" }), 403);
    // A stranger gets "no such organization", not "forbidden".
    await rejectsWith(collab.createProject(await register("eve"), org.id, { name: "Nope nope", key: "NOP" }), 404);
});

collabTest("project input is validated", async ({ collab, makeOrg }) => {
    const { org, owner } = await makeOrg("Validation Lab", "owner");
    for (const bad of [
        { name: "ab", key: "OK" },
        { name: "x".repeat(65), key: "OK" },
        { name: "Fine name", key: "1AB" },
        { name: "Fine name", key: "A" },
        { name: "Fine name", key: "TOOLONGKEY" },
        { name: "Fine name", key: "A-B" },
        { name: "Fine\u0000name", key: "OK" },
        { name: "Fine name", key: "OK", description: "y".repeat(2001) },
        {}
    ]) await rejectsWith(collab.createProject(owner, org.id, bad), 400);
    // Zero-width and bidi characters are stripped from descriptions rather than stored.
    const project = await collab.createProject(owner, org.id, { name: "Clean one", key: "CLN", description: "a​b‮c" });
    assert.equal(project.description, "abc");
});

collabTest("a project is visible only to its participants and org admins", async ({ collab, makeOrg, promote }) => {
    const { org, owner, ada, bob, cy } = await makeOrg("Visibility", "owner", ["ada", "bob", "cy"]);
    await promote(owner, org.id, ada);
    const project = await collab.createProject(owner, org.id, { name: "Secret sauce", key: "SEC" });

    // bob has no grant at all: 404 everywhere, and the project is absent from his list.
    await rejectsWith(collab.getProject(bob, org.id, project.id), 404);
    await rejectsWith(collab.listProjectMembers(bob, org.id, project.id), 404);
    await rejectsWith(collab.listProjectEvents(bob, org.id, project.id), 404);
    assert.equal((await collab.listProjects(bob, org.id)).items.length, 0);

    // Org admins see every project without being added.
    assert.equal((await collab.getProject(ada, org.id, project.id)).myRole, "lead");
    assert.equal((await collab.listProjects(ada, org.id)).items.length, 1);

    // A direct viewer can read but not change anything.
    await collab.addProjectMember(owner, org.id, project.id, { userId: bob.userId, role: "viewer" });
    assert.equal((await collab.getProject(bob, org.id, project.id)).myRole, "viewer");
    assert.equal((await collab.listProjects(bob, org.id)).items.length, 1);
    await rejectsWith(collab.updateProject(bob, org.id, project.id, { name: "Renamed" }), 403);
    await rejectsWith(collab.archiveProject(bob, org.id, project.id), 403);
    await rejectsWith(collab.addProjectMember(bob, org.id, project.id, { userId: cy.userId }), 403);
    await rejectsWith(collab.assignTeam(bob, org.id, project.id, { teamId: "x" }), 403);
});

collabTest("team assignment grants access; the effective role is the highest grant; teams cannot be leads", async ({ collab, makeOrg }) => {
    const { org, owner, ada, bob } = await makeOrg("Roles", "owner", ["ada", "bob"]);
    const project = await collab.createProject(owner, org.id, { name: "Platform", key: "PLT" });
    const team = await collab.createTeam(owner, org.id, { name: "Backend" });
    await collab.addTeamMember(owner, org.id, team.id, { userId: ada.userId });

    await rejectsWith(collab.getProject(ada, org.id, project.id), 404);
    await rejectsWith(collab.assignTeam(owner, org.id, project.id, { teamId: team.id, role: "lead" }), 400);
    await rejectsWith(collab.assignTeam(owner, org.id, project.id, { teamId: team.id, role: "root" }), 400);

    await collab.assignTeam(owner, org.id, project.id, { teamId: team.id, role: "viewer" });
    await rejectsWith(collab.assignTeam(owner, org.id, project.id, { teamId: team.id }), 409, "already_assigned");
    assert.equal((await collab.getProject(ada, org.id, project.id)).myRole, "viewer");
    assert.equal((await collab.listProjects(ada, org.id)).items.length, 1);

    // Direct contributor + team viewer: the higher one wins.
    await collab.addProjectMember(owner, org.id, project.id, { userId: ada.userId, role: "contributor" });
    assert.equal((await collab.getProject(ada, org.id, project.id)).myRole, "contributor");
    // Raising the team to contributor and dropping the direct grant keeps access through the team.
    await collab.setTeamAssignmentRole(owner, org.id, project.id, team.id, "contributor");
    await collab.removeProjectMember(owner, org.id, project.id, ada.userId);
    assert.equal((await collab.getProject(ada, org.id, project.id)).myRole, "contributor");

    // Leaving the team removes the access it carried; bob never had any.
    await collab.removeTeamMember(ada, org.id, team.id, ada.userId);
    await rejectsWith(collab.getProject(ada, org.id, project.id), 404);
    await rejectsWith(collab.getProject(bob, org.id, project.id), 404);

    // Unassigning drops a team's grant.
    await collab.addTeamMember(owner, org.id, team.id, { userId: bob.userId });
    assert.equal((await collab.getProject(bob, org.id, project.id)).myRole, "contributor");
    await collab.unassignTeam(owner, org.id, project.id, team.id);
    await rejectsWith(collab.getProject(bob, org.id, project.id), 404);
});

collabTest("project leads manage their own project; contributors do not", async ({ collab, makeOrg }) => {
    const { org, owner, ada, bob, cy } = await makeOrg("Leads", "owner", ["ada", "bob", "cy"]);
    const project = await collab.createProject(owner, org.id, { name: "Kernel work", key: "KRN" });
    await collab.addProjectMember(owner, org.id, project.id, { userId: ada.userId, role: "lead" });
    await collab.addProjectMember(owner, org.id, project.id, { userId: bob.userId, role: "contributor" });

    // A project lead who is only an org member can edit and manage members.
    assert.equal((await collab.updateProject(ada, org.id, project.id, { name: "Kernel work v2" })).name, "Kernel work v2");
    await collab.addProjectMember(ada, org.id, project.id, { userId: cy.userId, role: "viewer" });
    await collab.setProjectMemberRole(ada, org.id, project.id, cy.userId, "contributor");
    await rejectsWith(collab.addProjectMember(ada, org.id, project.id, { userId: cy.userId }), 409, "already_member");

    // A contributor cannot.
    await rejectsWith(collab.updateProject(bob, org.id, project.id, { name: "Mine now" }), 403);
    await rejectsWith(collab.setProjectMemberRole(bob, org.id, project.id, cy.userId, "lead"), 403);
    await rejectsWith(collab.removeProjectMember(bob, org.id, project.id, cy.userId), 403);
    // But anyone can step down from a project themselves.
    await collab.removeProjectMember(bob, org.id, project.id, bob.userId);
    await rejectsWith(collab.getProject(bob, org.id, project.id), 404);

    await rejectsWith(collab.updateProject(ada, org.id, project.id, { key: "NEW" }), 400);
    await rejectsWith(collab.setProjectMemberRole(ada, org.id, project.id, cy.userId, "root"), 400);
});

collabTest("archived projects are read-only until unarchived", async ({ collab, makeOrg }) => {
    const { org, owner, ada, bob } = await makeOrg("Archive", "owner", ["ada", "bob"]);
    const project = await collab.createProject(owner, org.id, { name: "Old thing", key: "OLD" });
    const team = await collab.createTeam(owner, org.id, { name: "Ops" });
    await collab.addProjectMember(owner, org.id, project.id, { userId: bob.userId, role: "contributor" });

    await rejectsWith(collab.archiveProject(bob, org.id, project.id), 403);
    const archived = await collab.archiveProject(owner, org.id, project.id);
    assert.equal(archived.status, "archived");
    assert.ok(archived.archivedAt);
    // Archiving twice is a no-op, not an error.
    assert.equal((await collab.archiveProject(owner, org.id, project.id)).status, "archived");

    await rejectsWith(collab.updateProject(owner, org.id, project.id, { name: "Renamed" }), 409, "project_archived");
    await rejectsWith(collab.addProjectMember(owner, org.id, project.id, { userId: ada.userId }), 409, "project_archived");
    await rejectsWith(collab.setProjectMemberRole(owner, org.id, project.id, bob.userId, "viewer"), 409, "project_archived");
    await rejectsWith(collab.removeProjectMember(owner, org.id, project.id, bob.userId), 409, "project_archived");
    await rejectsWith(collab.assignTeam(owner, org.id, project.id, { teamId: team.id }), 409, "project_archived");
    // Reading still works, for participants too.
    assert.equal((await collab.getProject(bob, org.id, project.id)).status, "archived");

    assert.equal((await collab.listProjects(owner, org.id)).items.length, 0);
    assert.equal((await collab.listProjects(owner, org.id, { status: "archived" })).items.length, 1);
    assert.equal((await collab.listProjects(owner, org.id, { status: "all" })).items.length, 1);
    await rejectsWith(collab.listProjects(owner, org.id, { status: "bogus" }), 400);

    await rejectsWith(collab.unarchiveProject(bob, org.id, project.id), 403);
    assert.equal((await collab.unarchiveProject(owner, org.id, project.id)).status, "active");
    await collab.updateProject(owner, org.id, project.id, { name: "Renamed" });
});

collabTest("removing someone from the organization revokes every project and team role, for good", async ({ collab, makeOrg, orgs }) => {
    const { org, owner, ada } = await makeOrg("Offboarding", "owner", ["ada"]);
    const project = await collab.createProject(owner, org.id, { name: "Ship it", key: "SHP" });
    const team = await collab.createTeam(owner, org.id, { name: "Crew" });
    await collab.addProjectMember(owner, org.id, project.id, { userId: ada.userId, role: "lead" });
    await collab.addTeamMember(owner, org.id, team.id, { userId: ada.userId, role: "lead" });

    await orgs.removeMember(owner, org.id, ada.userId);
    await collab.idle();
    await rejectsWith(collab.getProject(ada, org.id, project.id), 404);
    await rejectsWith(collab.listTeams(ada, org.id), 404);
    assert.deepEqual(await collab.listProjectMembers(owner, org.id, project.id).then((m) => m.map((x) => x.userId)), [owner.userId]);

    // Rejoining starts from nothing: old grants do not come back.
    await orgs.addMember(owner, org.id, ada.username);
    await rejectsWith(collab.getProject(ada, org.id, project.id), 404);
    assert.deepEqual(await collab.listTeamMembers(ada, org.id, team.id), []);
});

collabTest("project history is recorded with the actor taken from the session", async ({ collab, makeOrg }) => {
    const { org, owner, ada } = await makeOrg("History", "owner", ["ada"]);
    const project = await collab.createProject(owner, org.id, { name: "Audit me", key: "AUD" });
    const team = await collab.createTeam(owner, org.id, { name: "Auditors" });
    await collab.addProjectMember(owner, org.id, project.id, { userId: ada.userId, role: "viewer" });
    await collab.setProjectMemberRole(owner, org.id, project.id, ada.userId, "contributor");
    await collab.assignTeam(owner, org.id, project.id, { teamId: team.id });
    await collab.updateProject(owner, org.id, project.id, { description: "now with a description" });
    await collab.archiveProject(owner, org.id, project.id);
    await collab.unarchiveProject(owner, org.id, project.id);
    await collab.deleteTeam(owner, org.id, team.id);

    const { items } = await collab.listProjectEvents(ada, org.id, project.id, { limit: 50 });
    assert.deepEqual(items.map((e) => e.type).reverse(), [
        "project.created", "member.added", "member.role_changed", "team.assigned",
        "project.updated", "project.archived", "project.unarchived", "team.unassigned"
    ]);
    assert.ok(items.every((e) => e.actorId === owner.userId));
    assert.equal(items.at(-1).payload.to ?? items.at(-1).payload.key, "AUD");
    assert.deepEqual(items.find((e) => e.type === "team.unassigned").payload.reason, "team_deleted");

    // Newest first, paged by cursor.
    const first = await collab.listProjectEvents(ada, org.id, project.id, { limit: 3 });
    assert.equal(first.items.length, 3);
    const second = await collab.listProjectEvents(ada, org.id, project.id, { limit: 3, before: first.nextCursor });
    assert.ok(second.items[0].id < first.items[2].id);
    await rejectsWith(collab.listProjectEvents(ada, org.id, project.id, { before: "abc" }), 400, "bad_cursor");
});

collabTest("lists are paginated with stable keyset cursors", async ({ collab, makeOrg }) => {
    const { org, owner } = await makeOrg("Pagination", "owner");
    const keys = [];
    for (let i = 0; i < 7; i += 1) {
        keys.push((await collab.createProject(owner, org.id, { name: `Project ${i}`, key: `P${i}` })).id);
        await collab.createTeam(owner, org.id, { name: `Team ${i}` });
    }
    for (const list of [(opts) => collab.listProjects(owner, org.id, opts), (opts) => collab.listTeams(owner, org.id, opts)]) {
        const seen = [];
        let cursor;
        let pages = 0;
        do {
            const page = await list({ limit: 3, cursor });
            assert.ok(page.items.length <= 3);
            seen.push(...page.items.map((i) => i.id));
            cursor = page.nextCursor;
            pages += 1;
        } while (cursor);
        assert.equal(pages, 3);
        assert.equal(new Set(seen).size, 7, "every row exactly once");
    }
    await rejectsWith(collab.listProjects(owner, org.id, { cursor: "not-a-cursor" }), 400, "bad_cursor");
    await rejectsWith(collab.listProjects(owner, org.id, { limit: "0" }), 400);
    await rejectsWith(collab.listProjects(owner, org.id, { limit: "many" }), 400);
    // Oversized limits are clamped, not rejected.
    assert.equal((await collab.listProjects(owner, org.id, { limit: "100000" })).items.length, 7);
});

collabTest("per-organization project and team caps", async ({ collab, makeOrg }) => {
    const { org, owner } = await makeOrg("Caps", "owner");
    await collab.createProject(owner, org.id, { name: "First one", key: "ONE" });
    await collab.createProject(owner, org.id, { name: "Second one", key: "TWO" });
    await rejectsWith(collab.createProject(owner, org.id, { name: "Third one", key: "THR" }), 409, "project_limit");
    await collab.createTeam(owner, org.id, { name: "Alpha" });
    await rejectsWith(collab.createTeam(owner, org.id, { name: "Beta" }), 409, "team_limit");
}, { projectLimit: 2, teamLimit: 1 });
