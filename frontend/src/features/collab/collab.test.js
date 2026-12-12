import test from "node:test";
import assert from "node:assert/strict";
import { canContribute, canCreateProject, canManageProject, canManageRoster, canManageTeams } from "./permissions.js";
import { describeEvent } from "./events.js";

test("ui gating mirrors the backend access rules", () => {
  assert.equal(canCreateProject("owner"), true);
  assert.equal(canCreateProject("admin"), true);
  assert.equal(canCreateProject("member"), false);
  assert.equal(canManageTeams("member"), false);
  assert.equal(canManageProject("lead"), true);
  assert.equal(canManageProject("contributor"), false);
  assert.equal(canManageProject(null), false);
  assert.equal(canManageRoster("member", "lead"), true);
  assert.equal(canManageRoster("member", "member"), false);
  assert.equal(canManageRoster("admin", null), true);
});

test("history entries read as sentences", () => {
  assert.equal(describeEvent({ type: "project.created", actor: "ada", payload: {} }), "ada created the project");
  assert.equal(
    describeEvent({ type: "member.role_changed", actor: "ada", payload: { username: "bob", from: "viewer", to: "lead" } }),
    "ada changed bob from viewer to lead");
  assert.equal(describeEvent({ type: "team.unassigned", actor: null, payload: { teamName: "Ops", reason: "team_deleted" } }), "Team Ops was deleted and removed from the project");
  assert.equal(describeEvent({ type: "future.thing", payload: {} }), "future.thing");
  assert.equal(describeEvent({ type: "project.created", actor: null }), "Someone created the project");
});

test("contributors may tick tasks, viewers may not", () => {
  assert.equal(canContribute("lead"), true);
  assert.equal(canContribute("contributor"), true);
  assert.equal(canContribute("viewer"), false);
  assert.equal(canContribute(undefined), false);
});

test("milestone history reads as sentences", () => {
  const e = { type: "task.completed", actor: "bob", payload: { taskTitle: "Write docs", milestoneTitle: "Beta" } };
  assert.equal(describeEvent(e), 'bob completed task "Write docs" in Beta');
  assert.equal(describeEvent({ type: "milestone.closed", actor: "ada", payload: { milestoneTitle: "Beta", progress: 80 } }), "ada closed milestone Beta at 80%");
});
