import test from "node:test";
import assert from "node:assert/strict";
import { can, canActOn, ROLES } from "../src/orgs/roles.js";

test("only the owner can delete the organization or demote admins", () => {
    assert.equal(can(ROLES.OWNER, "org:delete"), true);
    assert.equal(can(ROLES.ADMIN, "org:delete"), false);
    assert.equal(can(ROLES.ADMIN, "members:demote"), false);
});

test("admins share day-to-day powers with the owner", () => {
    for (const p of ["members:add", "members:remove", "members:promote", "invites:manage", "code:rotate"]) {
        assert.equal(can(ROLES.ADMIN, p), true, p);
        assert.equal(can(ROLES.MEMBER, p), false, p);
    }
});

test("hierarchy requires strictly higher rank", () => {
    assert.equal(canActOn(ROLES.OWNER, ROLES.ADMIN), true);
    assert.equal(canActOn(ROLES.ADMIN, ROLES.MEMBER), true);
    assert.equal(canActOn(ROLES.ADMIN, ROLES.ADMIN), false);
    assert.equal(canActOn(ROLES.ADMIN, ROLES.OWNER), false);
    assert.equal(canActOn(ROLES.MEMBER, ROLES.MEMBER), false);
});

test("unknown roles and permissions are denied", () => {
    assert.equal(can("guest", "org:view"), false);
    assert.equal(can(ROLES.OWNER, "nonexistent"), false);
});
