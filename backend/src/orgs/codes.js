import { randomBytes, randomInt, createHash } from "node:crypto";

// Unambiguous alphabet (no 0/O, 1/I/L) so codes survive being read aloud.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10; // 32^10 = 2^50 combinations

export function generateOrgCode() {
    let raw = "";
    for (let i = 0; i < CODE_LENGTH; i += 1) raw += ALPHABET[randomInt(ALPHABET.length)];
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

export function normalizeOrgCode(input) {
    const raw = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (raw.length !== CODE_LENGTH || [...raw].some((c) => !ALPHABET.includes(c))) return null;
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

// Invite links carry 256 bits of entropy. Only the SHA-256 digest is stored,
// so a database leak does not yield usable links.
export function generateInviteToken() {
    return randomBytes(32).toString("base64url");
}

export const hashInviteToken = (token) => createHash("sha256").update(String(token)).digest("hex");
