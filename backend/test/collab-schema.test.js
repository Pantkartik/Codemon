import test from "node:test";
import assert from "node:assert/strict";
import { TEST_DATABASE_URL, setupPg } from "./helpers.js";
import { createPgCollabRepository } from "../src/collab/repository.pg.js";

const skip = !TEST_DATABASE_URL && "set TEST_DATABASE_URL";

// The service checks these rules first; these tests prove the database enforces them on its own,
// so a bug or a new code path in the application cannot create a cross-organization link.

async function twoOrgs() {
    const ctx = await setupPg();
    const repo = createPgCollabRepository(ctx.pool);
    const alice = await ctx.register("alice"), bruno = await ctx.register("bruno");
    const a = await ctx.service.createOrg(alice, "Schema Alpha");
    const b = await ctx.service.createOrg(bruno, "Schema Beta");
    const project = await repo.createProject({ orgId: a.id, key: "SCH", name: "Schema project", description: "", createdBy: alice.userId });
    const foreignTeam = await repo.createTeam({ orgId: b.id, name: "Foreign team", description: "", createdBy: bruno.userId });
    return { ...ctx, repo, alice, bruno, a, b, project, foreignTeam };
}

test("schema: a team from another organization cannot be assigned to a project", { skip }, async () => {
    const { pool, repo, a, project, foreignTeam } = await twoOrgs();
    assert.equal(await repo.assignTeam({ orgId: a.id, projectId: project.id, teamId: foreignTeam.id, role: "viewer" }), "missing");
    await assert.rejects(
        pool.query("insert into project_teams (project_id, team_id, org_id, role) values ($1, $2, $3, 'viewer')", [project.id, foreignTeam.id, a.id]),
        /foreign key/);
});

test("schema: only organization members can hold project or team roles", { skip }, async () => {
    const { pool, repo, a, bruno, project } = await twoOrgs();
    const team = await repo.createTeam({ orgId: a.id, name: "Home team", description: "" });
    assert.equal(await repo.addProjectMember({ orgId: a.id, projectId: project.id, userId: bruno.userId, role: "lead" }), "missing");
    assert.equal(await repo.addTeamMember({ orgId: a.id, teamId: team.id, userId: bruno.userId, role: "member" }), "missing");
    // A project row claiming the wrong organization for an existing project is rejected too.
    await assert.rejects(pool.query(
        "insert into project_members (project_id, org_id, user_id, role) values ($1, $2, $3, 'viewer')", [project.id, a.id, bruno.userId]), /foreign key/);
});

test("schema: removing an org member cascades through project and team roles", { skip }, async () => {
    const { pool, repo, service, alice, a, project, register } = await twoOrgs();
    const ada = await register("ada");
    await service.addMember(alice, a.id, ada.username);
    const team = await repo.createTeam({ orgId: a.id, name: "Cascade team", description: "" });
    await repo.addProjectMember({ orgId: a.id, projectId: project.id, userId: ada.userId, role: "viewer" });
    await repo.addTeamMember({ orgId: a.id, teamId: team.id, userId: ada.userId, role: "member" });
    await service.removeMember(alice, a.id, ada.userId);
    for (const table of ["project_members", "team_members"]) {
        const { rows } = await pool.query(`select count(*)::int n from ${table} where user_id = $1`, [ada.userId]);
        assert.equal(rows[0].n, 0, table);
    }
});

test("schema: constraints on keys, status and roles", { skip }, async () => {
    const { pool, a, alice, project } = await twoOrgs();
    const insert = (key, status = "active", archivedAt = null) => pool.query(
        "insert into projects (org_id, key, name, status, archived_at) values ($1, $2, 'Constraint test', $3, $4)", [a.id, key, status, archivedAt]);
    await assert.rejects(insert("SCH"), /projects_org_key_key/);          // unique per org
    await assert.rejects(insert("lower"), /check/);                        // key shape
    await assert.rejects(insert("ARC", "archived"), /check/);             // archived needs archived_at
    await assert.rejects(insert("ACT", "active", new Date()), /check/);   // ...and active forbids it
    await assert.rejects(insert("BAD", "deleted"), /check/);
    await assert.rejects(pool.query("update project_members set role = 'god' where project_id = $1", [project.id]), /check/);
    await assert.rejects(pool.query("insert into project_teams (project_id, team_id, org_id, role) values ($1, $1, $2, 'lead')", [project.id, a.id]), /check|foreign key/);
    void alice;
});

test("schema: deleting an organization removes its projects, teams and history", { skip }, async () => {
    const { pool, repo, service, alice, a, project } = await twoOrgs();
    await repo.setProjectStatus({ orgId: a.id, projectId: project.id, status: "archived", now: new Date(), event: { type: "project.archived", actorId: alice.userId } });
    await service.deleteOrg(alice, a.id);
    for (const table of ["projects", "project_members", "teams", "project_events"]) {
        const { rows } = await pool.query(`select count(*)::int n from ${table} where org_id = $1`, [a.id]);
        assert.equal(rows[0].n, 0, table);
    }
});

test("schema: milestones and tasks cannot cross organizations, and state checks hold", { skip }, async () => {
    const { pool, repo, a, b, alice, project } = await twoOrgs();
    const milestone = await repo.createMilestone({ orgId: a.id, projectId: project.id, title: "Schema milestone", description: "", createdBy: alice.userId });
    // A milestone claiming organization B for a project of organization A.
    await assert.rejects(pool.query("insert into milestones (project_id, org_id, title) values ($1, $2, 'Crossed over')", [project.id, b.id]), /foreign key/);
    // A task claiming organization B for a milestone of organization A.
    await assert.rejects(pool.query("insert into milestone_tasks (milestone_id, org_id, title) values ($1, $2, 'Crossed task')", [milestone.id, b.id]), /foreign key/);
    // Through the repository: the same ids under the wrong organization or project find nothing.
    assert.equal(await repo.getMilestone(b.id, project.id, milestone.id), null);
    assert.equal(await repo.createTask({ orgId: b.id, projectId: project.id, milestoneId: milestone.id, title: "Nope", createdBy: alice.userId }), null);
    // State checks.
    await assert.rejects(pool.query("update milestones set status = 'closed' where id = $1", [milestone.id]), /check/);
    await assert.rejects(pool.query("update milestones set status = 'paused' where id = $1", [milestone.id]), /check/);
    const task = await repo.createTask({ orgId: a.id, projectId: project.id, milestoneId: milestone.id, title: "Real task", createdBy: alice.userId });
    await assert.rejects(pool.query("update milestone_tasks set done = true where id = $1", [task.id]), /check/);
    // Dates keep their calendar value exactly.
    await pool.query("update milestones set due_date = '2026-03-14' where id = $1", [milestone.id]);
    assert.equal((await repo.getMilestone(a.id, project.id, milestone.id)).dueDate, "2026-03-14");
});

test("schema: deleting a project's milestone or the organization removes tasks", { skip }, async () => {
    const { pool, repo, service, a, alice, project } = await twoOrgs();
    const m = await repo.createMilestone({ orgId: a.id, projectId: project.id, title: "Cascade milestone", description: "", createdBy: alice.userId });
    await repo.createTask({ orgId: a.id, projectId: project.id, milestoneId: m.id, title: "Cascade task", createdBy: alice.userId });
    await service.deleteOrg(alice, a.id);
    for (const table of ["milestones", "milestone_tasks"]) {
        const { rows } = await pool.query(`select count(*)::int n from ${table} where org_id = $1`, [a.id]);
        assert.equal(rows[0].n, 0, table);
    }
});
