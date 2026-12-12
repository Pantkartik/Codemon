// Path rules for the shared workspace tree. Paths are POSIX-style, relative, "/"-separated.
// backend/src/collab/fileTree.js enforces the same rules on the server; keep the two in step.

export const MAX_NAME_LENGTH = 100;
export const MAX_PATH_LENGTH = 240;
export const MAX_DEPTH = 12;

// Characters that break paths on Windows/macOS checkouts or the GitHub push, plus control characters.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\:*?"<>|\u0000-\u001f\u007f]/;

/** Validate one segment. Returns an error message, or null when the name is acceptable. */
export function validateName(name) {
  if (typeof name !== "string") return "Enter a name.";
  if (name.length === 0 || name.trim().length === 0) return "Enter a name.";
  if (name !== name.trim()) return "A name cannot start or end with a space.";
  if (name === "." || name === "..") return `"${name}" is not a valid name.`;
  if (name.includes("/")) return "A name cannot contain a slash. Create folders one level at a time.";
  if (FORBIDDEN.test(name)) return 'A name cannot contain \\ : * ? " < > | or control characters.';
  if (name.endsWith(".")) return "A name cannot end with a dot.";
  if (name.length > MAX_NAME_LENGTH) return `A name can be at most ${MAX_NAME_LENGTH} characters.`;
  return null;
}

/** Validate a full path. Returns an error message, or null. */
export function validatePath(path) {
  if (typeof path !== "string" || path.length === 0) return "Enter a name.";
  if (path.length > MAX_PATH_LENGTH) return `A path can be at most ${MAX_PATH_LENGTH} characters.`;
  const parts = path.split("/");
  if (parts.length > MAX_DEPTH) return `Folders can be nested at most ${MAX_DEPTH} levels deep.`;
  for (const part of parts) {
    const error = validateName(part);
    if (error) return error;
  }
  return null;
}

export const joinPath = (parent, name) => (parent ? `${parent}/${name}` : name);
export const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);
export const parentPath = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const isSameOrDescendant = (path, ancestor) => path === ancestor || path.startsWith(`${ancestor}/`);
export const ancestorsOf = (path) => {
  const parts = path.split("/");
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
};

/** Case-insensitive identity: "Readme.md" and "README.md" collide, as they would on macOS and Windows. */
export const pathKey = (path) => path.toLowerCase();

export function languageFor(path) {
  const ext = path?.includes(".") ? path.split(".").pop().toLowerCase() : "";
  return ({
    js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
    ts: "typescript", tsx: "typescript", json: "json", css: "css", html: "html", htm: "html",
    md: "markdown", py: "python", java: "java", c: "c", cpp: "cpp", h: "c", go: "go", rs: "rust",
    sh: "shell", yml: "yaml", yaml: "yaml", xml: "xml", sql: "sql",
  })[ext] ?? "plaintext";
}
