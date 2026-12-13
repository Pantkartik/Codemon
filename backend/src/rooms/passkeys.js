import { createHmac, timingSafeEqual } from "node:crypto";

export const PASSKEY_LENGTH = 8;
export const PASSKEY_RULE = `Passkey must be exactly ${PASSKEY_LENGTH} characters.`;

// The only rule is the length. Characters are the owner's choice (letters, digits, symbols, spaces), but
// control characters are refused: they cannot be typed reliably or shown back.
export function validatePasskey(passkey) {
    if (typeof passkey !== "string") return PASSKEY_RULE;
    if ([...passkey].length !== PASSKEY_LENGTH) return PASSKEY_RULE;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(passkey)) return "Passkey cannot contain control characters.";
    return null;
}

/** Deterministic keyed digest, so the database can enforce uniqueness without storing the passkey. */
export const hashPasskey = (passkey, secret) => createHmac("sha256", secret).update(passkey).digest("hex");

export function passkeyMatches(passkey, storedHash, secret) {
    if (typeof passkey !== "string" || !storedHash) return false;
    const a = Buffer.from(hashPasskey(passkey, secret), "hex");
    const b = Buffer.from(storedHash, "hex");
    return a.length === b.length && timingSafeEqual(a, b);
}
