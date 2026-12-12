import test from "node:test";
import assert from "node:assert/strict";
import { canReportBug, canContribute, canCreateProject, canManageProject, canManageRoster, canManageTeams } from "./permissions.js";
import { describeEvent } from "./events.js";
import { groupByDay, scheduleOf, eventParams, dayOf } from "./timelineModel.js";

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

test("timeline groups newest-first events by UTC day and keeps order", () => {
  const ev = (id, iso) => ({ id, createdAt: iso });
  const groups = groupByDay([ev(5, "2030-01-02T23:59:59.000Z"), ev(4, "2030-01-02T00:00:00.000Z"), ev(3, "2030-01-01T23:00:00.000Z")]);
  assert.deepEqual(groups.map((g) => [g.day, g.items.map((e) => e.id)]), [["2030-01-02", [5, 4]], ["2030-01-01", [3]]]);
  assert.equal(dayOf("2030-01-01T00:00:00.000Z"), "2030-01-01");
  assert.deepEqual(groupByDay([]), []);
});

test("schedule orders by due date with undated milestones last", () => {
  const m = [{ title: "C", dueDate: null }, { title: "B", dueDate: "2030-02-01" }, { title: "A", dueDate: "2030-01-01" }, { title: "Z", dueDate: null }];
  assert.deepEqual(scheduleOf(m).map((x) => x.title), ["A", "B", "C", "Z"]);
});

test("timeline filters are sent only when set", () => {
  assert.deepEqual(eventParams({ category: "all", actorId: "", from: "", to: "" }, { limit: 30 }), { limit: 30 });
  assert.deepEqual(eventParams({ category: "bugs", actorId: "u1", from: "2030-01-01", to: "2030-01-31" }), { category: "bugs", actorId: "u1", from: "2030-01-01", to: "2030-01-31" });
});

import { authorHue, authorHandle, contrastOnHex, AUTHOR_LIGHTNESS, AUTHOR_SATURATION } from "./authorColor.js";

test("author colour is deterministic, case-insensitive and spread across hues", () => {
  assert.equal(authorHue("Ada"), authorHue("ada"));
  const hues = new Set(["test90", "test91", "test92", "test1234", "ana", "bob", "carol"].map(authorHue));
  assert.ok(hues.size >= 6);
  assert.equal(authorHandle("ada"), "@ada");
  assert.equal(authorHandle(undefined), "@former-member");
});

test("author text meets WCAG AA (4.5:1) on both themes for every hue", () => {
  for (let h = 0; h < 360; h += 1) {
    assert.ok(contrastOnHex(h, AUTHOR_SATURATION, AUTHOR_LIGHTNESS.dark, "#18181d") >= 4.5, `dark hue ${h}`);
    assert.ok(contrastOnHex(h, AUTHOR_SATURATION, AUTHOR_LIGHTNESS.light, "#f0f0f4") >= 4.5, `light hue ${h}`);
  }
});
