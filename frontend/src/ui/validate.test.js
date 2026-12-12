import test from "node:test";
import assert from "node:assert/strict";
import { authRules, validateAll, email, compose, required, minLength } from "./validate.js";

test("compose reports only the first failure", () => {
  const check = compose(required("Name"), minLength("Name", 3));
  assert.equal(check(""), "Name is required.");
  assert.equal(check("ab"), "Name must be at least 3 characters.");
  assert.equal(check("abc"), "");
});
test("email accepts normal addresses and rejects obvious typos", () => {
  assert.equal(email("a@b.co"), "");
  assert.notEqual(email("a@b"), "");
  assert.notEqual(email("a b@c.com"), "");
});
test("register rules cover username, email and password", () => {
  const errors = validateAll({ username: "ab", email: "nope", password: "short" }, authRules("register"));
  assert.deepEqual(Object.keys(errors).sort(), ["email", "password", "username"]);
});
test("login rules need an identifier and password only", () => {
  assert.deepEqual(validateAll({ identifier: "kay", password: "longenough" }, authRules("login")), {});
  assert.deepEqual(Object.keys(validateAll({ identifier: "", password: "" }, authRules("login"))).sort(), ["identifier", "password"]);
});
