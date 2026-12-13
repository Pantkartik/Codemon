import test from "node:test";
import assert from "node:assert/strict";
import { clamp01, stickyProgress, enterProgress, wordsLit, wordOpacity, tabForProgress, windowScale } from "./motion.js";

test("clamp01 bounds", () => {
  assert.equal(clamp01(-3), 0);
  assert.equal(clamp01(4), 1);
  assert.equal(clamp01(0.4), 0.4);
});

test("stickyProgress runs 0..1 across the extra scroll distance", () => {
  assert.equal(stickyProgress(100, 2000, 800), 0);
  assert.equal(stickyProgress(0, 2000, 800), 0);
  assert.equal(stickyProgress(-600, 2000, 800), 0.5);
  assert.equal(stickyProgress(-1200, 2000, 800), 1);
  assert.equal(stickyProgress(-5000, 2000, 800), 1);
});

test("stickyProgress does not divide by zero when the section fits in the viewport", () => {
  assert.equal(stickyProgress(10, 700, 800), 0);
  assert.equal(stickyProgress(-10, 700, 800), 1);
});

test("enterProgress is 0 below the fold and 1 once the top passes the end line", () => {
  assert.equal(enterProgress(900, 300, 800), 0);
  assert.equal(enterProgress(280, 300, 800), 1);
  const mid = enterProgress(540, 300, 800);
  assert.ok(mid > 0 && mid < 1);
});

test("words light in order and never leave [floor, 1]", () => {
  const lit = wordsLit(10, 0.5);
  assert.equal(lit, 5);
  assert.equal(wordOpacity(0, lit), 1);
  assert.equal(wordOpacity(4, lit), 1);
  assert.equal(wordOpacity(9, lit), 0.22);
  const half = wordOpacity(5, 5.5);
  assert.ok(half > 0.22 && half < 1);
});

test("tabForProgress waits for the window to grow, then splits the rest evenly", () => {
  assert.equal(tabForProgress(0, 4), 0);
  assert.equal(tabForProgress(0.3, 4), 0);
  assert.equal(tabForProgress(0.5, 4), 1);
  assert.equal(tabForProgress(0.7, 4), 2);
  assert.equal(tabForProgress(1, 4), 3);
});

test("windowScale grows then holds", () => {
  assert.equal(windowScale(0), 0.84);
  assert.equal(windowScale(0.3), 1);
  assert.equal(windowScale(0.9), 1);
});
