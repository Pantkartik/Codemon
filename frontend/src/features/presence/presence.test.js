import test from "node:test";
import assert from "node:assert/strict";
import { colorFor, PRESENCE_PALETTE } from "./colors.js";

test("colour is stable per name and always from the palette", () => {
  assert.equal(colorFor("kartik"), colorFor("kartik"));
  for (const n of ["a", "bob", "carol-99", ""]) assert.ok(PRESENCE_PALETTE.includes(colorFor(n)));
});
