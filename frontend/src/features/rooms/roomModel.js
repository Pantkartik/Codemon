// Pure helpers for the rooms lobby. Kept out of App.jsx so the rules can be tested without a browser.

export const PASSKEY_LENGTH = 8;

/** The only passkey rule: exactly 8 characters (any kind). Returns an error message or "". */
export function passkeyError(passkey) {
  if ([...String(passkey ?? "")].length !== PASSKEY_LENGTH) return `Passkey must be exactly ${PASSKEY_LENGTH} characters.`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(passkey)) return "Passkey cannot contain control characters.";
  return "";
}

/**
 * The server sends the rooms this user may see: their own (flagged `mine`) and everyone's public rooms.
 * "My rooms" is exactly the ones they created; "Public rooms" is the open ones created by others.
 */
export function splitRooms(rooms) {
  const list = Array.isArray(rooms) ? rooms : [];
  return {
    mine: list.filter((r) => r.mine),
    open: list.filter((r) => !r.mine && r.type === "public"),
  };
}

// The room a tab is in survives a page refresh, so a refresh puts you back instead of dropping you in the
// lobby. Only the room ID is kept (sessionStorage is per tab, like the sign-in); never the passkey.
const KEY = "codemon.activeRoom";

export const saveActiveRoom = (id, storage = globalThis.sessionStorage) => { try { storage.setItem(KEY, id); } catch { /* storage unavailable */ } };
export const clearActiveRoom = (storage = globalThis.sessionStorage) => { try { storage.removeItem(KEY); } catch { /* storage unavailable */ } };
export const loadActiveRoom = (storage = globalThis.sessionStorage) => { try { return storage.getItem(KEY) || null; } catch { return null; } };
