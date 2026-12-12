import test from "node:test";
import assert from "node:assert/strict";
import { canActOn, canDemote, canPromote, canManage } from "./permissions.js";

test("ui gating mirrors the backend hierarchy", () => {
  assert.equal(canManage("admin"), true);
  assert.equal(canManage("member"), false);
  assert.equal(canActOn("admin", "admin"), false);
  assert.equal(canActOn("owner", "admin"), true);
  assert.equal(canPromote("admin", "member"), true);
  assert.equal(canDemote("admin", "admin"), false);
  assert.equal(canDemote("owner", "admin"), true);
});
