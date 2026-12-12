// Server-side guard for the shared file tree. The browser validates names before it writes, but the
// server cannot trust a browser: a modified client could put a path such as "a/../b" or "x/" into the shared
// document, and because that document is persisted every later visitor would load it. Keep these rules
// in step with frontend/src/features/explorer/paths.js.

export const MAX_NAME_LENGTH = 100;
export const MAX_PATH_LENGTH = 240;
export const MAX_DEPTH = 12;

const FORBIDDEN = /[\\:*?"<>|\u0000-\u001f\u007f]/;

export function validName(name) {
    return typeof name === "string" && name.length > 0 && name === name.trim() &&
        name !== "." && name !== ".." && !name.includes("/") && !FORBIDDEN.test(name) &&
        !name.endsWith(".") && name.length <= MAX_NAME_LENGTH;
}

export function validPath(path) {
    if (typeof path !== "string" || path.length === 0 || path.length > MAX_PATH_LENGTH) return false;
    const parts = path.split("/");
    return parts.length <= MAX_DEPTH && parts.every(validName);
}

/**
 * Remove newly added entries whose path is invalid from the `files` and `folders` maps of a document.
 *
 * Only additions are checked, so a room that already holds legacy entries is left alone (the client
 * tolerates and hides those); what this stops is *new* bad data entering and being persisted.
 * Removals are applied with a distinct origin so they do not re-trigger this observer.
 */
export function enforceFileTreeIntegrity(ySocketIO, { onReject = () => {} } = {}) {
    const ORIGIN = "file-tree-integrity";
    ySocketIO.on("document-loaded", (doc) => {
        for (const name of ["files", "folders"]) {
            const map = doc.getMap(name);
            map.observe((event, transaction) => {
                if (transaction.origin === ORIGIN) return;
                const bad = [];
                for (const [key, change] of event.changes.keys) {
                    if (change.action !== "delete" && !validPath(key)) bad.push(key);
                }
                if (bad.length === 0) return;
                // Defer: a transaction cannot be started from inside its own observer.
                queueMicrotask(() => {
                    doc.transact(() => bad.forEach((key) => map.delete(key)), ORIGIN);
                    onReject({ map: name, paths: bad });
                });
            });
        }
    });
}
