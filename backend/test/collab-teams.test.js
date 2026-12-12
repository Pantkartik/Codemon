import assert from "node:assert/strict";
import { collabTest, rejectsWith } from "./collab-helpers.js";

collabTest("only org admins create, rename and delete teams; names are unique per organization", async ({ collab, makeOrg, promote }) => {
    const { org, owner, ada, bob } = await makeOrg("Teams", "owner", ["ada", "bob"]);
    await promote(owner, org.id, ada);

    const team = await collab.createTeam(ada, org.id, { name: "Frontend", description: "UI work" });
    assert.equal(team.memberCount, 0);
    await rejectsWith(collab.createTeam(owner, org.id, { name: "frontend" }), 409, "team_exists");
    await rejectsWith(collab.createTeam(owner, org.id, { name: "x" }), 400);
    await rejectsWith(collab.createTeam(owner, org.id, { name: "Bad <name>" }), 400);

    await rejectsWith(collab.createTeam(bob, org.id, { name: "Nope" }), 403);
    await rejectsWith(collab.updateTeam(bob, org.id, team.id, { name: "Mine" }), 403);
    await rejectsWith(collab.deleteTeam(bob, org.id, team.id), 403);

    const other = await collab.createTeam(owner, org.id, { name: "Backend" });
    await rejectsWith(collab.updateTeam(owner, org.id, other.id, { name: "FRONTEND" }), 409, "team_exists");
    assert.equal((await collab.updateTeam(owner, org.id, other.id, { name: "Backend v2" })).name, "Backend v2");

    // Everyone in the organization can see the directory of teams.
    assert.equal((await collab.listTeams(bob, org.id)).items.length, 2);
    await collab.deleteTeam(owner, org.id, team.id);
    await rejectsWith(collab.getTeam(bob, org.id, team.id), 404);
});

collabTest("team leads manage their roster; members and outsiders cannot", async ({ collab, makeOrg }) => {
    const { org, owner, ada, bob, cy, dee } = await makeOrg("Rosters", "owner", ["ada", "bob", "cy", "dee"]);
    const team = await collab.createTeam(owner, org.id, { name: "Infra" });

    await rejectsWith(collab.addTeamMember(ada, org.id, team.id, { userId: bob.userId }), 403);
    await collab.addTeamMember(owner, org.id, team.id, { userId: ada.userId, role: "lead" });
    await collab.addTeamMember(owner, org.id, team.id, { userId: dee.userId, role: "lead" });
    await collab.addTeamMember(owner, org.id, team.id, { userId: bob.userId });

    // The lead can add and remove ordinary members.
    await collab.addTeamMember(ada, org.id, team.id, { userId: cy.userId });
    await rejectsWith(collab.addTeamMember(ada, org.id, team.id, { userId: cy.userId }), 409, "already_member");
    await collab.removeTeamMember(ada, org.id, team.id, cy.userId);
    // ...but cannot appoint leads, change roles, or remove another lead.
    await rejectsWith(collab.addTeamMember(ada, org.id, team.id, { userId: cy.userId, role: "lead" }), 403);
    await rejectsWith(collab.setTeamMemberRole(ada, org.id, team.id, bob.userId, "lead"), 403);
    await rejectsWith(collab.removeTeamMember(ada, org.id, team.id, dee.userId), 403);
    // An ordinary member cannot manage the roster, but can leave.
    await rejectsWith(collab.addTeamMember(bob, org.id, team.id, { userId: cy.userId }), 403);
    await rejectsWith(collab.removeTeamMember(bob, org.id, team.id, ada.userId), 403);
    await collab.removeTeamMember(bob, org.id, team.id, bob.userId);
    // A non-member naming themselves has nothing to leave.
    await rejectsWith(collab.removeTeamMember(cy, org.id, team.id, cy.userId), 404);

    // Org admins appoint and remove leads.
    await collab.setTeamMemberRole(owner, org.id, team.id, dee.userId, "member");
    assert.deepEqual((await collab.listTeamMembers(cy, org.id, team.id)).map((m) => m.role).sort(), ["lead", "member"]);
    await rejectsWith(collab.addTeamMember(owner, org.id, team.id, { userId: bob.userId, role: "boss" }), 400);
});

collabTest("deleting a team removes the access it granted and records it on each project", async ({ collab, makeOrg }) => {
    const { org, owner, ada } = await makeOrg("Cascade", "owner", ["ada"]);
    const p1 = await collab.createProject(owner, org.id, { name: "Project one", key: "ONE" });
    const p2 = await collab.createProject(owner, org.id, { name: "Project two", key: "TWO" });
    const team = await collab.createTeam(owner, org.id, { name: "Crew" });
    await collab.addTeamMember(owner, org.id, team.id, { userId: ada.userId });
    await collab.assignTeam(owner, org.id, p1.id, { teamId: team.id });
    await collab.assignTeam(owner, org.id, p2.id, { teamId: team.id, role: "viewer" });
    assert.equal((await collab.listProjects(ada, org.id)).items.length, 2);

    await collab.deleteTeam(owner, org.id, team.id);
    assert.equal((await collab.listProjects(ada, org.id)).items.length, 0);
    assert.deepEqual(await collab.listProjectTeams(owner, org.id, p1.id), []);
    for (const p of [p1, p2]) {
        const { items } = await collab.listProjectEvents(owner, org.id, p.id);
        assert.equal(items[0].type, "team.unassigned");
        assert.equal(items[0].payload.teamName, "Crew");
    }
});
