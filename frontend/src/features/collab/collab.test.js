import test from "node:test";
import assert from "node:assert/strict";
import { canReportBug, canContribute, canCreateProject, canManageProject, canManageRoster, canManageTeams } from "./permissions.js";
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

test("only people who can test or fix may file bugs", () => {
  assert.equal(canReportBug("tester"), true);
  assert.equal(canReportBug("contributor"), true);
  assert.equal(canReportBug("lead"), true);
  assert.equal(canReportBug("viewer"), false);
  assert.equal(canReportBug(null), false);
});

test("bug history reads as sentences", () => {
  const p = { bugNumber: 3, bugTitle: "Cursor jumps" };
  assert.equal(describeEvent({ type: "bug.status_changed", actor: "ada", payload: { ...p, from: "in_progress", to: "resolved" } }), "ada moved bug #3 \u201cCursor jumps\u201d from in progress to resolved");
  assert.equal(describeEvent({ type: "bug.assignment_approved", actor: "ada", payload: { ...p, resolver: "bob" } }), "ada approved bob as resolver of bug #3 \u201cCursor jumps\u201d");
  assert.equal(describeEvent({ type: "bug.commented", actor: "bob", payload: {} }), "bob commented on a bug");
});
