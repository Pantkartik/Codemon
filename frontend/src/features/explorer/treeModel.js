import { ancestorsOf, baseName, parentPath, validatePath } from "./paths.js";

// Natural, case-insensitive ordering so "file2" sorts before "file10", like the VS Code explorer.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const byName = (a, b) => collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Build the explorer tree from the shared document's file paths and explicit (possibly empty) folder paths.
 *
 * This never throws. The shared document is written by many clients and persisted, so it can hold entries
 * this build did not create (legacy keys such as "src/", a file and a folder with the same path created
 * concurrently). Rendering must survive all of them:
 *   - entries with an invalid path are skipped and reported in `skipped`;
 *   - when a path is both a file and a folder, the folder wins and the file is reported in `conflicts`.
 * A Map is used for children so names like "constructor" or "__proto__" are ordinary names.
 *
 * Returns { root, skipped, conflicts }. Folders sort before files; each group sorts naturally by name.
 */
export function buildTree(filePaths = [], folderPaths = []) {
  const skipped = [];
  const conflicts = [];
  const root = { type: "folder", name: "", path: "", children: new Map() };
  const folders = new Map([["", root]]);

  const ensureFolder = (path) => {
    if (folders.has(path)) return folders.get(path);
    const parent = ensureFolder(parentPath(path));
    const node = { type: "folder", name: baseName(path), path, children: new Map() };
    parent.children.set(node.name, node);
    folders.set(path, node);
    return node;
  };

  const validFolders = [];
  for (const path of folderPaths) {
    if (validatePath(path)) skipped.push(path);
    else validFolders.push(path);
  }
  const validFiles = [];
  for (const path of filePaths) {
    if (validatePath(path)) skipped.push(path);
    else validFiles.push(path);
  }

  // Every folder, explicit or implied by a file path, exists before files are placed.
  for (const path of validFolders) ensureFolder(path);
  for (const path of validFiles) for (const ancestor of ancestorsOf(path)) ensureFolder(ancestor);

  for (const path of validFiles) {
    if (folders.has(path)) { conflicts.push(path); continue; }
    const parent = folders.get(parentPath(path));
    parent.children.set(baseName(path), { type: "file", name: baseName(path), path });
  }

  const sort = (folder) => {
    const children = [...folder.children.values()];
    const dirs = children.filter((c) => c.type === "folder").sort(byName);
    const files = children.filter((c) => c.type === "file").sort(byName);
    folder.sorted = [...dirs, ...files];
    dirs.forEach(sort);
  };
  sort(root);
  return { root, skipped, conflicts };
}

/** Rows in display order, honouring expansion. Used for rendering and keyboard navigation. */
export function flattenVisible(root, expanded) {
  const rows = [];
  const walk = (folder, level) => {
    for (const node of folder.sorted) {
      rows.push({ node, level, parent: folder.path });
      if (node.type === "folder" && expanded.has(node.path)) walk(node, level + 1);
    }
  };
  walk(root, 0);
  return rows;
}

export function findNode(root, path) {
  if (path === "") return root;
  let node = root;
  for (const part of path.split("/")) {
    node = node.type === "folder" ? node.children.get(part) : undefined;
    if (!node) return undefined;
  }
  return node;
}

/** Icon family for a file name; every kind maps to an SVG in FileIcon.jsx. */
export function fileKind(name) {
  const lower = name.toLowerCase();
  if (lower === "package.json" || lower === "package-lock.json") return "package";
  const ext = lower.includes(".") ? lower.split(".").pop() : "";
  if (["js", "jsx", "mjs", "cjs"].includes(ext)) return "js";
  if (["ts", "tsx"].includes(ext)) return "ts";
  if (ext === "json") return "json";
  if (["css", "scss", "less"].includes(ext)) return "css";
  if (["html", "htm"].includes(ext)) return "html";
  if (["md", "mdx", "txt"].includes(ext)) return "text";
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico"].includes(ext)) return "image";
  if (["py", "java", "c", "cpp", "h", "go", "rs", "sh", "sql"].includes(ext)) return "code";
  if (["yml", "yaml", "toml", "xml", "env"].includes(ext) || lower.startsWith(".")) return "config";
  return "file";
}
