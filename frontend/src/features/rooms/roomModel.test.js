import test from "node:test";
import assert from "node:assert/strict";
import { passkeyError, splitRooms, saveActiveRoom, loadActiveRoom, clearActiveRoom } from "./roomModel.js";

test("passkey: exactly 8 characters, no composition rules", () => {
  for (const ok of ["abcdefgh", "ABCDEFGH", "12345678", "!!!!!!!!", "ab cd ef", "ünïcödé8"]) assert.equal(passkeyError(ok), "");
  for (const bad of ["", "abc", "abcdefg", "abcdefghi", undefined]) assert.match(passkeyError(bad), /exactly 8/);
  assert.match(passkeyError("ab\tdefgh"), /control/);
});

test("rooms split into the user's own rooms and other people's public rooms", () => {
  const rooms = [
    { id: "a", type: "public", mine: true },
    { id: "b", type: "private", mine: true },
    { id: "c", type: "public", mine: false },
    { id: "d", type: "private", mine: false },
  ];
  const { mine, open } = splitRooms(rooms);
  assert.deepEqual(mine.map((r) => r.id), ["a", "b"]);
  assert.deepEqual(open.map((r) => r.id), ["c"]); // someone else's private room is never offered
  assert.deepEqual(splitRooms(null), { mine: [], open: [] });
});

test("the active room is remembered per tab and can be cleared", () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  assert.equal(loadActiveRoom(storage), null);
  saveActiveRoom("hackathon", storage);
  assert.equal(loadActiveRoom(storage), "hackathon");
  clearActiveRoom(storage);
  assert.equal(loadActiveRoom(storage), null);
  assert.equal(loadActiveRoom({ getItem() { throw new Error("blocked"); } }), null);
});
