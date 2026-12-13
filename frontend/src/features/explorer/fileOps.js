import * as Y from "yjs";
import { deleteFileComments, moveComments } from "../comments/commentModel.js";
import { ancestorsOf, baseName, isSameOrDescendant, joinPath, MAX_DEPTH, MAX_PATH_LENGTH, parentPath, pathKey, validateName, validatePath } from "./paths.js";

// Structure operations on the shared document. Each one validates, then applies all of its changes in a
// single Yjs transaction, so a collaborator sees either the old tree or the new one, never half a rename.
//
// Document layout:
//   files:   Y.Map<path, Y.Text>     file contents (unchanged from earlier builds, so old rooms keep working)
//   folders: Y.Map<path, true>       explicit folders, so empty folders survive; implied folders still work
//   history / blame: Y.Map<path, …>  per-file metadata, moved along with the file on rename
//   comments: Y.Map<id, Comment>     inline code comments (features/comments), re-anchored on rename, dropped on delete

const ok = (path) => ({ ok: true, path });
const fail = (error) => ({ ok: false, error });

export function makeContext(ydoc, author = "unknown") {
  return {
    ydoc,
    author,
    files: ydoc.getMap("files"),
    folders: ydoc.getMap("folders"),
    history: ydoc.getMap("history"),
    blame: ydoc.getMap("blame"),
  };
}

export const filePaths = (ctx) => Array.from(ctx.files.keys());
export const folderPaths = (ctx) => Array.from(ctx.folders.keys());

function allFolderPaths(ctx) {
  const set = new Set(folderPaths(ctx));
  for (const path of filePaths(ctx)) for (const a of ancestorsOf(path)) set.add(a);
  return set;
}

export function kindOf(ctx, path) {
  if (allFolderPaths(ctx).has(path)) return "folder";
  if (ctx.files.has(path)) return "file";
  return null;
}

// Case-insensitive collision lookup across files and folders. `ignore` lets a rename that only changes case through.
function taken(ctx, path, ignore) {
  const key = pathKey(path);
  for (const existing of [...filePaths(ctx), ...allFolderPaths(ctx)]) {
    if (ignore && isSameOrDescendant(existing, ignore)) continue;
    if (pathKey(existing) === key) return true;
  }
  return false;
}

function checkParent(ctx, parent) {
  if (parent === "") return null;
  if (ctx.files.has(parent) && !allFolderPaths(ctx).has(parent)) return "That location is a file, not a folder.";
  return null;
}

function checkNew(ctx, parent, name, ignore) {
  const nameError = validateName(name);
  if (nameError) return nameError;
  const parentError = checkParent(ctx, parent);
  if (parentError) return parentError;
  const path = joinPath(parent, name);
  const pathError = validatePath(path);
  if (pathError) return pathError;
  if (taken(ctx, path, ignore)) return `"${name}" already exists here.`;
  return null;
}

function markAncestors(ctx, path) {
  for (const a of ancestorsOf(path)) if (!ctx.folders.has(a)) ctx.folders.set(a, true);
}

export function createFile(ctx, parent, name) {
  const error = checkNew(ctx, parent, name);
  if (error) return fail(error);
  const path = joinPath(parent, name);
  ctx.ydoc.transact(() => {
    markAncestors(ctx, path);
    ctx.files.set(path, new Y.Text(""));
    ctx.history.set(path, [{ author: ctx.author, timestamp: Date.now(), summary: "Created file" }]);
  });
  return ok(path);
}

export function createFolder(ctx, parent, name) {
  const error = checkNew(ctx, parent, name);
  if (error) return fail(error);
  const path = joinPath(parent, name);
  ctx.ydoc.transact(() => {
    markAncestors(ctx, path);
    ctx.folders.set(path, true);
  });
  return ok(path);
}

export function renameEntry(ctx, path, newName) {
  const kind = kindOf(ctx, path);
  if (!kind) return fail("That item no longer exists.");
  const parent = parentPath(path);
  if (newName === baseName(path)) return ok(path);
  const error = checkNew(ctx, parent, newName, path);
  if (error) return fail(error);
  const target = joinPath(parent, newName);

  if (kind === "file") {
    ctx.ydoc.transact(() => moveFile(ctx, path, target));
    return ok(target);
  }
  const prefix = `${path}/`;
  const files = filePaths(ctx).filter((p) => p.startsWith(prefix));
  const folders = folderPaths(ctx).filter((p) => isSameOrDescendant(p, path));
  const remap = (p) => target + p.slice(path.length);
  for (const p of [...files, ...folders]) {
    const moved = remap(p);
    if (moved.length > MAX_PATH_LENGTH || moved.split("/").length > MAX_DEPTH) return fail("The renamed folder would be nested too deeply.");
  }
  ctx.ydoc.transact(() => {
    for (const p of files) moveFile(ctx, p, remap(p));
    for (const p of folders) { ctx.folders.delete(p); ctx.folders.set(remap(p), true); }
    ctx.folders.set(target, true);
    markAncestors(ctx, target);
  });
  return ok(target);
}

// A Y.Text cannot be re-keyed, so a move copies the text and carries history and blame with it.
// Trade-off: keystrokes sent to the old Y.Text by someone mid-edit during the move are not carried over.
function moveFile(ctx, from, to) {
  const text = ctx.files.get(from);
  const moved = new Y.Text(text ? text.toString() : "");
  ctx.files.set(to, moved);
  moveComments(ctx.ydoc, from, to, moved);
  ctx.files.delete(from);
  for (const map of [ctx.history, ctx.blame]) {
    if (map.has(from)) { map.set(to, map.get(from)); map.delete(from); }
  }
}

export function deleteEntry(ctx, path) {
  const kind = kindOf(ctx, path);
  if (!kind) return fail("That item no longer exists.");
  ctx.ydoc.transact(() => {
    const doomedFiles = filePaths(ctx).filter((p) => isSameOrDescendant(p, path));
    const doomedFolders = folderPaths(ctx).filter((p) => isSameOrDescendant(p, path));
    for (const p of doomedFiles) { ctx.files.delete(p); ctx.history.delete(p); ctx.blame.delete(p); deleteFileComments(ctx.ydoc, p); }
    for (const p of doomedFolders) ctx.folders.delete(p);
  });
  return ok(path);
}

/** Count of files that deleting `path` would remove, for the confirmation text. */
export const countFilesUnder = (ctx, path) => filePaths(ctx).filter((p) => isSameOrDescendant(p, path)).length;

/** Follow a rename for any path that pointed inside the renamed entry (for example the open file). */
export const remapPath = (path, from, to) => (path && isSameOrDescendant(path, from) ? to + path.slice(from.length) : path);

/** Pick a file to open after the current one disappeared: first file in sorted order, or null. */
export function firstFile(ctx) {
  return filePaths(ctx).sort()[0] ?? null;
}
