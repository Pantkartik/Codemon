import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { validateName, validatePath, MAX_DEPTH, MAX_NAME_LENGTH, MAX_PATH_LENGTH, ancestorsOf } from "./paths.js";
import { buildTree, flattenVisible, findNode, fileKind } from "./treeModel.js";
import { countFilesUnder, createFile, createFolder, deleteEntry, filePaths, folderPaths, kindOf, makeContext, remapPath, renameEntry } from "./fileOps.js";
import { loadExpanded, pruneExpanded, saveExpanded } from "./expansionStore.js";

const names = (folder) => folder.sorted.map((n) => `${n.type === "folder" ? "d" : "f"}:${n.name}`);
const newCtx = (author = "kartik") => makeContext(new Y.Doc(), author);

test("name and path validation", () => {
  for (const ok of ["main.js", "a b", ".env", "constructor", "__proto__", "日本語.txt"]) assert.equal(validateName(ok), null, ok);
  for (const bad of ["", "  ", " a", "a ", ".", "..", "a/b", "a\\b", "a:b", "a*", "a?", 'a"', "a<b", "a|b", "a\u0000", "ends.", "x".repeat(MAX_NAME_LENGTH + 1)]) {
    assert.notEqual(validateName(bad), null, JSON.stringify(bad));
  }
  assert.equal(validatePath("src/app/main.js"), null);
  assert.notEqual(validatePath("src/../etc"), null);
  assert.notEqual(validatePath("/abs"), null);
  assert.notEqual(validatePath("a//b"), null);
  assert.notEqual(validatePath("a/".repeat(MAX_DEPTH) + "f"), null);
  assert.notEqual(validatePath(Array(MAX_PATH_LENGTH).fill("a").join("/")), null);
  assert.deepEqual(ancestorsOf("a/b/c.js"), ["a", "a/b"]);
});

// Regression: these exact shapes threw inside the old buildFileTree, which unmounted the whole React tree
// (black screen, collaborators dropped) and then did it again on every login because the data was persisted.
test("buildTree survives a file and folder sharing a path, and names like constructor or __proto__", () => {
  for (const files of [["x", "x/y"], ["x/y", "x"], ["constructor/a"], ["__proto__/a", "toString"], ["src/", "a//b", "../up", "ok.js"]]) {
    assert.doesNotThrow(() => buildTree(files, []), JSON.stringify(files));
  }
  const clash = buildTree(["x", "x/y"], []);
  assert.deepEqual(names(clash.root), ["d:x"]);
  assert.deepEqual(clash.conflicts, ["x"]);
  assert.deepEqual(names(findNode(clash.root, "x")), ["f:y"]);

  const junk = buildTree(["src/", "a//b", "../up", "ok.js"], ["", "bad/..", "fine"]);
  assert.deepEqual(names(junk.root), ["d:fine", "f:ok.js"]);
  assert.equal(junk.skipped.length, 5);

  const proto = buildTree(["__proto__/a", "constructor"], []);
  assert.deepEqual(names(proto.root), ["d:__proto__", "f:constructor"]);
});

test("folders sort before files, names sort naturally and case-insensitively, empty folders show", () => {
  const { root } = buildTree(["b.js", "A.js", "file10.js", "file2.js", "src/z.js", "src/a.js", "zeta/x.js"], ["empty", "src/lib"]);
  assert.deepEqual(names(root), ["d:empty", "d:src", "d:zeta", "f:A.js", "f:b.js", "f:file2.js", "f:file10.js"]);
  assert.deepEqual(names(findNode(root, "src")), ["d:lib", "f:a.js", "f:z.js"]);
});

test("flattenVisible honours expansion and findNode resolves paths", () => {
  const { root } = buildTree(["a/b/c.js", "a/d.js", "e.js"], []);
  assert.deepEqual(flattenVisible(root, new Set()).map((r) => r.node.path), ["a", "e.js"]);
  const rows = flattenVisible(root, new Set(["a", "a/b"]));
  assert.deepEqual(rows.map((r) => [r.node.path, r.level]), [["a", 0], ["a/b", 1], ["a/b/c.js", 2], ["a/d.js", 1], ["e.js", 0]]);
  assert.equal(findNode(root, "a/b/c.js").type, "file");
  assert.equal(findNode(root, "a/nope"), undefined);
  assert.equal(findNode(root, "e.js/child"), undefined);
});

test("file kinds map to icon families", () => {
  assert.equal(fileKind("app.jsx"), "js");
  assert.equal(fileKind("index.TS"), "ts");
  assert.equal(fileKind("package.json"), "package");
  assert.equal(fileKind("data.json"), "json");
  assert.equal(fileKind("logo.svg"), "image");
  assert.equal(fileKind(".gitignore"), "config");
  assert.equal(fileKind("LICENSE"), "file");
});

test("creating files and folders validates, nests, and rejects duplicates case-insensitively", () => {
  const ctx = newCtx();
  assert.deepEqual(createFolder(ctx, "", "src"), { ok: true, path: "src" });
  assert.deepEqual(createFile(ctx, "src", "main.js"), { ok: true, path: "src/main.js" });
  assert.equal(ctx.history.get("src/main.js")[0].author, "kartik");
  assert.equal(createFolder(ctx, "", "SRC").ok, false, "folder differing only by case");
  assert.equal(createFile(ctx, "src", "MAIN.js").ok, false, "file differing only by case");
  assert.equal(createFile(ctx, "", "src").ok, false, "file named like an existing folder");
  assert.equal(createFolder(ctx, "", "src/x").ok, false, "slash in name");
  assert.equal(createFile(ctx, "", "..").ok, false);
  assert.equal(createFile(ctx, "src/main.js", "x.js").ok, false, "cannot create inside a file");
  assert.match(createFile(ctx, "", "x\\y").error, /cannot contain/);
  // Explicit folders keep existing when empty and when the last file goes.
  assert.deepEqual(folderPaths(ctx), ["src"]);
  deleteEntry(ctx, "src/main.js");
  assert.equal(kindOf(ctx, "src"), "folder");
});

test("depth limit is enforced", () => {
  const ctx = newCtx();
  let parent = "";
  for (let i = 0; i < MAX_DEPTH; i += 1) { const r = createFolder(ctx, parent, `d${i}`); assert.equal(r.ok, true); parent = r.path; }
  assert.equal(createFolder(ctx, parent, "too-deep").ok, false);
});

test("renaming a file keeps its content, history and blame; renaming a folder moves everything in one transaction", () => {
  const ctx = newCtx();
  createFolder(ctx, "", "src");
  createFolder(ctx, "src", "lib");
  createFile(ctx, "src", "a.js");
  createFile(ctx, "src/lib", "b.js");
  ctx.files.get("src/a.js").insert(0, "hello");
  ctx.blame.set("src/a.js", { 1: { author: "kartik" } });

  assert.deepEqual(renameEntry(ctx, "src/a.js", "renamed.js"), { ok: true, path: "src/renamed.js" });
  assert.equal(ctx.files.get("src/renamed.js").toString(), "hello");
  assert.equal(ctx.files.has("src/a.js"), false);
  assert.equal(ctx.history.has("src/renamed.js"), true);
  assert.equal(ctx.blame.has("src/a.js"), false);

  let batches = 0;
  ctx.ydoc.on("afterTransaction", () => { batches += 1; });
  assert.deepEqual(renameEntry(ctx, "src", "app"), { ok: true, path: "app" });
  assert.equal(batches, 1, "a folder rename is one atomic update for collaborators");
  assert.deepEqual(filePaths(ctx).sort(), ["app/lib/b.js", "app/renamed.js"]);
  assert.deepEqual(folderPaths(ctx).sort(), ["app", "app/lib"]);
  assert.equal(ctx.history.has("app/lib/b.js"), true);
  assert.equal(kindOf(ctx, "src"), null);

  assert.equal(renameEntry(ctx, "app", "APP").ok, true, "case-only rename is allowed");
  createFile(ctx, "", "other");
  assert.equal(renameEntry(ctx, "APP", "OTHER").ok, false, "cannot rename onto an existing name");
  assert.equal(renameEntry(ctx, "APP", "a/b").ok, false);
  assert.equal(renameEntry(ctx, "missing", "x").ok, false);
  assert.deepEqual(renameEntry(ctx, "other", "other"), { ok: true, path: "other" });
});

test("deleting a folder removes descendants, metadata and explicit subfolders; counts for the confirmation", () => {
  const ctx = newCtx();
  createFolder(ctx, "", "src");
  createFolder(ctx, "src", "empty");
  createFile(ctx, "src", "a.js");
  createFile(ctx, "", "keep.js");
  createFile(ctx, "", "src2.js");
  assert.equal(countFilesUnder(ctx, "src"), 1);
  assert.equal(deleteEntry(ctx, "src").ok, true);
  assert.deepEqual(filePaths(ctx).sort(), ["keep.js", "src2.js"], "a sibling that merely shares a prefix survives");
  assert.deepEqual(folderPaths(ctx), []);
  assert.equal(ctx.history.has("src/a.js"), false);
  assert.equal(deleteEntry(ctx, "src").ok, false);
});

test("remapPath follows a rename for the open file", () => {
  assert.equal(remapPath("src/a.js", "src", "app"), "app/a.js");
  assert.equal(remapPath("src2/a.js", "src", "app"), "src2/a.js");
  assert.equal(remapPath(null, "src", "app"), null);
});

test("two collaborators converge, and a concurrent file/folder clash renders on both sides", () => {
  const a = newCtx("alice"), b = newCtx("bob");
  const sync = () => {
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc));
    Y.applyUpdate(a.ydoc, Y.encodeStateAsUpdate(b.ydoc));
  };
  createFile(a, "", "x");     // alice makes a file called x...
  createFolder(b, "", "x");   // ...while bob, offline from her, makes a folder called x
  createFile(b, "x", "y.js");
  sync();
  for (const ctx of [a, b]) {
    const { root } = buildTree(filePaths(ctx), folderPaths(ctx));
    assert.deepEqual(names(root), ["d:x"]);
  }
  assert.deepEqual(filePaths(a).sort(), filePaths(b).sort());
  // Late joiner built purely from the persisted update sees the same thing.
  const late = newCtx("carol");
  Y.applyUpdate(late.ydoc, Y.encodeStateAsUpdate(a.ydoc));
  assert.deepEqual(names(buildTree(filePaths(late), folderPaths(late)).root), ["d:x"]);
});

test("expanded state is persisted per room, ignores corrupt data and is pruned", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  saveExpanded("room-1", new Set(["src", "src/lib"]), storage);
  assert.deepEqual([...loadExpanded("room-1", storage)].sort(), ["src", "src/lib"]);
  assert.equal(loadExpanded("room-2", storage).size, 0);

  for (const garbage of ["{not json", "42", '{"a":1}', "null", '["ok", 5, null, {"x":1}]']) {
    store.set("codemon:explorer:r", garbage);
    assert.doesNotThrow(() => loadExpanded("r", storage));
  }
  assert.deepEqual([...loadExpanded("r", storage)], ["ok"]);
  assert.doesNotThrow(() => saveExpanded("r", new Set(["a"]), { setItem() { throw new Error("quota"); } }));
  assert.equal(loadExpanded("r", undefined).size, 0);

  const kept = pruneExpanded(new Set(["a", "gone"]), (p) => p === "a");
  assert.deepEqual([...kept], ["a"]);
  const same = new Set(["a"]);
  assert.equal(pruneExpanded(same, () => true), same, "unchanged set keeps identity so no re-render loop");
});
