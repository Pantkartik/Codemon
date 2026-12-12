import assert from "node:assert/strict";
import { collabTest, rejectsWith } from "./collab-helpers.js";

// Two organizations, and people with power in one trying to reach into the other.
async function twoOrgs({ makeOrg, orgs, collab }) {
    const a = await makeOrg("Org Alpha", "alice", ["amy"]);
    const b = await makeOrg("Org Beta", "bruno", ["beth"]);
    const projectA = await collab.createProject(a.owner, a.org.id, { name: "Alpha project", key: "ALP" });
    const projectB = await collab.createProject(b.owner, b.org.id, { name: "Beta project", key: "BET" });
    const teamA = await collab.createTeam(a.owner, a.org.id, { name: "Alpha team" });
    const teamB = await collab.createTeam(b.owner, b.org.id, { name: "Beta team" });
    void orgs;
    return { a, b, projectA, projectB, teamA, teamB };
}

collabTest("an owner of another organization cannot read or change anything, by either path", async (ctx) => {
    const { collab } = ctx;
    const { a, b, projectA, teamA } = await twoOrgs(ctx);
    const bruno = b.owner;

    // Using Alpha's id in the path: not a member, so the whole organization is "not found".
    await rejectsWith(collab.getProject(bruno, a.org.id, projectA.id), 404);
    await rejectsWith(collab.listProjects(bruno, a.org.id), 404);
    await rejectsWith(collab.updateProject(bruno, a.org.id, projectA.id, { name: "Hijacked" }), 404);
    await rejectsWith(collab.archiveProject(bruno, a.org.id, projectA.id), 404);
    await rejectsWith(collab.addProjectMember(bruno, a.org.id, projectA.id, { userId: bruno.userId, role: "lead" }), 404);
    await rejectsWith(collab.listProjectEvents(bruno, a.org.id, projectA.id), 404);
    await rejectsWith(collab.getTeam(bruno, a.org.id, teamA.id), 404);
    await rejectsWith(collab.deleteTeam(bruno, a.org.id, teamA.id), 404);
    await rejectsWith(collab.createProject(bruno, a.org.id, { name: "Planted", key: "PLT" }), 404);

    // Using Beta's path (where bruno IS the owner) with Alpha's resource ids: still not found.
    await rejectsWith(collab.getProject(bruno, b.org.id, projectA.id), 404);
    await rejectsWith(collab.updateProject(bruno, b.org.id, projectA.id, { name: "Hijacked" }), 404);
    await rejectsWith(collab.archiveProject(bruno, b.org.id, projectA.id), 404);
    await rejectsWith(collab.addProjectMember(bruno, b.org.id, projectA.id, { userId: bruno.userId }), 404);
    await rejectsWith(collab.getTeam(bruno, b.org.id, teamA.id), 404);
    await rejectsWith(collab.updateTeam(bruno, b.org.id, teamA.id, { name: "Hijacked" }), 404);
    await rejectsWith(collab.deleteTeam(bruno, b.org.id, teamA.id), 404);
    await rejectsWith(collab.addTeamMember(bruno, b.org.id, teamA.id, { userId: bruno.userId }), 404);

    // Alpha's data is untouched.
    assert.equal((await collab.getProject(a.owner, a.org.id, projectA.id)).name, "Alpha project");
    assert.equal((await collab.getTeam(a.owner, a.org.id, teamA.id)).name, "Alpha team");
});

collabTest("a team or user from another organization can never be linked in", async (ctx) => {
    const { collab } = ctx;
    const { a, b, projectA, projectB, teamA, teamB } = await twoOrgs(ctx);

    // Beta's team cannot be assigned to Alpha's project, even by Alpha's owner.
    await rejectsWith(collab.assignTeam(a.owner, a.org.id, projectA.id, { teamId: teamB.id }), 404);
    await rejectsWith(collab.setTeamAssignmentRole(a.owner, a.org.id, projectA.id, teamB.id, "viewer"), 404);
    await rejectsWith(collab.unassignTeam(a.owner, a.org.id, projectA.id, teamB.id), 404);
    assert.deepEqual(await collab.listProjectTeams(a.owner, a.org.id, projectA.id), []);
    // Nor can a team id be smuggled in as something that is not a string.
    await rejectsWith(collab.assignTeam(a.owner, a.org.id, projectA.id, { teamId: { $ne: null } }), 404);

    // People who are not in Alpha cannot hold roles in Alpha.
    await rejectsWith(collab.addProjectMember(a.owner, a.org.id, projectA.id, { userId: b.owner.userId }), 404);
    await rejectsWith(collab.addTeamMember(a.owner, a.org.id, teamA.id, { userId: b.beth.userId }), 404);
    await rejectsWith(collab.addProjectMember(a.owner, a.org.id, projectA.id, { userId: ["x"] }), 404);
    await rejectsWith(collab.addProjectMember(a.owner, a.org.id, projectA.id, { userId: "00000000-0000-4000-8000-000000000000" }), 404);

    // A person who belongs to both organizations only ever has the role the path's organization gives them.
    await ctx.orgs.addMember(b.owner, b.org.id, a.amy.username);
    assert.equal((await collab.listProjects(a.amy, b.org.id)).items.length, 0);
    await collab.addProjectMember(b.owner, b.org.id, projectB.id, { userId: a.amy.userId, role: "lead" });
    assert.equal((await collab.getProject(a.amy, b.org.id, projectB.id)).myRole, "lead");
    await rejectsWith(collab.getProject(a.amy, a.org.id, projectB.id), 404);
    await rejectsWith(collab.getProject(a.amy, a.org.id, projectA.id), 404, "not_found"); // amy has no grant in Alpha
    // Being a lead in Beta gives nothing in Alpha.
    await rejectsWith(collab.updateProject(a.amy, a.org.id, projectA.id, { name: "Nope" }), 404);
});

collabTest("an admin in one organization is only a plain member in another", async (ctx) => {
    const { collab, promote, orgs } = ctx;
    const { a, b, projectB } = await twoOrgs(ctx);
    await orgs.addMember(b.owner, b.org.id, a.amy.username);
    await promote(a.owner, a.org.id, a.amy);                       // admin of Alpha
    await rejectsWith(collab.getProject(a.amy, b.org.id, projectB.id), 404);    // plain member of Beta: no implicit access
    await rejectsWith(collab.createProject(a.amy, b.org.id, { name: "Escalate", key: "ESC" }), 403);
    await rejectsWith(collab.createTeam(a.amy, b.org.id, { name: "Escalate" }), 403);
});
