// Which folders are expanded is a per-user, per-room view preference, so it lives in localStorage and
// never in the shared document. Stored data is untrusted: it may be from an older build or hand-edited,
// and a bad value must degrade to "everything collapsed" rather than break rendering.

const key = (roomId) => `codemon:explorer:${roomId}`;

export function loadExpanded(roomId, storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(key(roomId)) ?? "null");
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((p) => typeof p === "string").slice(0, 500));
  } catch {
    return new Set();
  }
}

export function saveExpanded(roomId, expanded, storage = globalThis.localStorage) {
  try {
    storage?.setItem(key(roomId), JSON.stringify([...expanded].slice(0, 500)));
  } catch {
    // Private mode or a full quota: the tree still works, it just will not be remembered.
  }
}

/** Drop expanded paths that no longer exist (deleted or renamed), so the stored list cannot grow forever. */
export function pruneExpanded(expanded, folderExists) {
  const next = new Set([...expanded].filter(folderExists));
  return next.size === expanded.size ? expanded : next;
}
