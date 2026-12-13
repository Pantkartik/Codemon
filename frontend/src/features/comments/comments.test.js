import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  COMMENT_PALETTE, MAX_COMMENT_LENGTH, addComment, anchorAt, cleanText, commentCss, commentsForFile, deleteComment,
  editComment, authorInitial, timeAgo, isHexColor, labelText, loadCommentColor, normalizeColor, recolorAuthor, resolveIndex, saveCommentColor, triggerLength,
} from "./commentModel.js";
import { createFile, deleteEntry, makeContext, renameEntry } from "../explorer/fileOps.js";

function room(content = "const a = 1;\nconst b = 2;\n") {
  const doc = new Y.Doc();
  const ctx = makeContext(doc, "ana");
  createFile(ctx, "", "main.js");
  doc.getMap("files").get("main.js").insert(0, content);
  return { doc, ctx };
}

test("@comment fires only when it starts a word", () => {
  assert.equal(triggerLength("@comment"), 8);
  assert.equal(triggerLength("x = 1; // @comment"), 8);
  assert.equal(triggerLength("  @comment"), 8);
  assert.equal(triggerLength("mail@comment"), 0);
  assert.equal(triggerLength("@@comment"), 0);
  assert.equal(triggerLength("a.@comment"), 0);
  assert.equal(triggerLength("@comments"), 0);
  assert.equal(triggerLength("@commen"), 0);
});

test("a comment is stored, listed and follows the code it was attached to", () => {
  const { doc } = room();
  const text = doc.getMap("files").get("main.js");
  const res = addComment(doc, { file: "main.js", anchor: anchorAt(doc, "main.js", 13), text: "  rename b  ", author: "ana", color: "#7AA2F7" });
  assert.ok(res.ok);
  assert.equal(res.comment.text, "rename b");
  assert.equal(res.comment.color, "#7aa2f7");
  assert.equal(resolveIndex(doc, res.comment), 13);
  text.insert(0, "// header\n"); // someone edits above
  assert.equal(resolveIndex(doc, res.comment), 23);
  assert.equal(commentsForFile(doc, "main.js").length, 1);
  assert.equal(commentsForFile(doc, "other.js").length, 0);
});

test("comments sync to another client in the room", () => {
  const { doc } = room();
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
  addComment(doc, { file: "main.js", anchor: anchorAt(doc, "main.js", 5), text: "hi", author: "ana", color: "#9ece6a" });
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
  const seen = commentsForFile(peer, "main.js");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].author, "ana");
  assert.equal(resolveIndex(peer, seen[0]), 5);
});

test("validation: empty, oversized and anonymous comments are rejected or clipped", () => {
  const { doc } = room();
  const base = { file: "main.js", anchor: anchorAt(doc, "main.js", 0), author: "ana" };
  assert.equal(addComment(doc, { ...base, text: "   " }).ok, false);
  assert.equal(addComment(doc, { ...base, text: "x", author: "" }).ok, false);
  assert.equal(addComment(doc, { ...base, text: "x", file: "missing.js" }).ok, false);
  assert.equal(cleanText("a".repeat(MAX_COMMENT_LENGTH + 50)).length, MAX_COMMENT_LENGTH);
});

test("only the author edits or deletes; deleted comments disappear for everyone", () => {
  const { doc } = room();
  const { comment } = addComment(doc, { file: "main.js", anchor: anchorAt(doc, "main.js", 0), text: "first", author: "ana" });
  assert.equal(editComment(doc, comment.id, "hijack", "bob").ok, false);
  assert.equal(deleteComment(doc, comment.id, "bob").ok, false);
  assert.equal(editComment(doc, comment.id, "  ", "ana").ok, false);
  assert.ok(editComment(doc, comment.id, "second", "ana").ok);
  const [edited] = commentsForFile(doc, "main.js");
  assert.equal(edited.text, "second");
  assert.ok(edited.updatedAt);
  assert.ok(deleteComment(doc, comment.id, "ana").ok);
  assert.equal(commentsForFile(doc, "main.js").length, 0);
  assert.ok(deleteComment(doc, comment.id, "ana").ok, "deleting twice is harmless");
  assert.equal(editComment(doc, comment.id, "x", "ana").ok, false);
});

test("renaming a file keeps its comments attached, deleting a file removes them", () => {
  const { doc, ctx } = room();
  addComment(doc, { file: "main.js", anchor: anchorAt(doc, "main.js", 13), text: "keep me", author: "ana" });
  assert.ok(renameEntry(ctx, "main.js", "app.js").ok);
  assert.equal(commentsForFile(doc, "main.js").length, 0);
  const [moved] = commentsForFile(doc, "app.js");
  assert.equal(moved.text, "keep me");
  assert.equal(resolveIndex(doc, moved), 13);
  assert.ok(deleteEntry(ctx, "app.js").ok);
  assert.equal(commentsForFile(doc, "app.js").length, 0);
  assert.equal(doc.getMap("comments").size, 0);
});

test("changing the colour setting recolours only that author's comments", () => {
  const { doc } = room();
  addComment(doc, { file: "main.js", anchor: anchorAt(doc, "main.js", 0), text: "a", author: "ana", color: "#7aa2f7" });
  addComment(doc, { file: "main.js", anchor: anchorAt(doc, "main.js", 0), text: "b", author: "bob", color: "#9ece6a" });
  recolorAuthor(doc, "ana", "#ff9e64");
  const byAuthor = Object.fromEntries(commentsForFile(doc, "main.js").map((c) => [c.author, c.color]));
  assert.deepEqual(byAuthor, { ana: "#ff9e64", bob: "#9ece6a" });
});

test("css only carries validated ids and colours, so a peer cannot inject styles", () => {
  const css = commentCss([
    { id: "cabc123456", color: "#aabbcc" },
    { id: "cabc123457", color: "red;}body{display:none" },
    { id: 'c1"}*{x:y', color: "#aabbcc" },
  ]);
  assert.equal(css, ".cmt-label.cmt-c-cabc123456,.cmt-card.cmt-c-cabc123456{--cc:#aabbcc}");
  assert.equal(normalizeColor("javascript:1"), "#e0af68");
  assert.ok(COMMENT_PALETTE.every(isHexColor));
  assert.equal(labelText({ author: "ana\nbob" }), "ana bob");
});

test("the colour setting persists per user and survives bad storage", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(loadCommentColor(storage, "ana"), "#e0af68");
  saveCommentColor(storage, "ana", "#7AA2F7");
  assert.equal(loadCommentColor(storage, "ana"), "#7aa2f7");
  assert.equal(loadCommentColor(storage, "bob"), "#e0af68");
  assert.equal(loadCommentColor({ getItem() { throw new Error("denied"); } }, "ana"), "#e0af68");
  store.set("codemon.commentColor:eve", "not-a-colour");
  assert.equal(loadCommentColor(storage, "eve"), "#e0af68");
});

// The label/card use a light tint of the chosen colour behind normal theme text, so contrast is
// bounded by the tint, whatever hue (even pure white or black) the user picks.
const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, pct) => a.map((v, i) => v * pct + b[i] * (1 - pct));
const ratio = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };

test("label text keeps 4.5:1 contrast on the tint for any chosen colour in both themes", () => {
  const themes = { dark: { surface: "#111115", text: "#ececf1" }, light: { surface: "#ffffff", text: "#17171c" } };
  for (const [name, t] of Object.entries(themes)) {
    for (const colour of [...COMMENT_PALETTE, "#ffffff", "#000000", "#ffff00", "#00ffff", "#ff0000"]) {
      const bg = mix(rgb(colour), rgb(t.surface), 0.22); // must match --cmt-tint in App.css
      assert.ok(ratio(rgb(t.text), bg) >= 4.5, `${name} ${colour}: ${ratio(rgb(t.text), bg).toFixed(2)}`);
    }
  }
});

test("pressing Enter or typing at the end of a commented line does not drag the comment down", () => {
  const { doc } = room("alpha\nbeta\n");
  const text = doc.getMap("files").get("main.js");
  addComment(doc, { file: "main.js", anchor: anchorAt(doc, "main.js", 5), text: "on alpha", author: "ana" });
  const where = () => text.toString().slice(0, resolveIndex(doc, commentsForFile(doc, "main.js")[0])).split("\n").length;
  assert.equal(where(), 1);
  text.insert(5, "\n");        // Enter at the end of line 1
  assert.equal(where(), 1);
  text.insert(6, "\n\nxyz");    // more blank lines, then typing on the new line
  assert.equal(where(), 1);
  text.insert(5, " tail");      // typing at the end of the commented line itself
  assert.equal(where(), 1);
  text.insert(0, "top\n");      // a line added above shifts it down with the code, as it should
  assert.equal(where(), 2);
});

test("relative time and initials", () => {
  const now = 1_000_000_000_000;
  assert.equal(timeAgo(now - 5_000, now), "just now");
  assert.equal(timeAgo(now - 5 * 60_000, now), "5 min ago");
  assert.equal(timeAgo(now - 3 * 3_600_000, now), "3 h ago");
  assert.equal(timeAgo(now - 2 * 86_400_000, now), "2 d ago");
  assert.equal(timeAgo(null, now), "");
  assert.equal(authorInitial("kartik"), "K");
  assert.equal(authorInitial("@ana"), "A");
  assert.equal(authorInitial(""), "?");
});
