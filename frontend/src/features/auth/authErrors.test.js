import test from "node:test";
import assert from "node:assert/strict";
import { authFailureMessage } from "./authErrors.js";

test("uses the server's own message when there is one", () => {
  assert.equal(authFailureMessage(401, { message: "Invalid email/username or password." }), "Invalid email/username or password.");
});

test("a non-JSON 5xx (crashed deployment) is reported as a server problem, not as failed authentication", () => {
  const text = authFailureMessage(500, {});
  assert.match(text, /server/i);
  assert.match(text, /500/);
  assert.doesNotMatch(text, /Authentication failed/);
});

test("a 404 from the platform points at misconfiguration", () => {
  assert.match(authFailureMessage(404, {}), /404/);
});

test("other statuses without a message keep the generic fallback", () => {
  assert.equal(authFailureMessage(400, {}), "Authentication failed.");
});

test("the status code is included for any 5xx, not only 500", () => {
  assert.match(authFailureMessage(502, {}), /502/);
  assert.match(authFailureMessage(503, {}), /503/);
});
