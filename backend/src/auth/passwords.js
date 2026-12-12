import { randomBytes, createHash, timingSafeEqual, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";

const scrypt = promisify(scryptCallback);

// Argon2id, OWASP's first choice for password storage. These are the OWASP
// minimum "m=19 MiB, t=2, p=1" parameters: memory-hard enough to make GPU
// cracking expensive, light enough that one login does not stall a small server.
// Raise them in one place if the hardware allows; old hashes are rehashed on the
// next successful login (see needsRehash). The parameters are stored inside each
// hash, so changing them never invalidates existing passwords.
// (algorithm: 2 is Argon2id; the library exports it as a const enum.)
export const ARGON2_OPTIONS = Object.freeze({ algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });

export const hashPassword = (password) => argonHash(password, ARGON2_OPTIONS);

const isArgon2id = (stored) => stored.startsWith("$argon2id$");
const equal = (a, b) => a.length === b.length && timingSafeEqual(a, b);

/**
 * Verifies against the current format and the two formats this project used
 * earlier (salted scrypt, then unsalted SHA-256 from the original Auth service).
 * Legacy hashes are only ever read, and callers should rehash after success.
 */
export async function verifyPassword(password, stored) {
    if (typeof stored !== "string") return false;
    if (isArgon2id(stored)) {
        try { return await argonVerify(stored, password); } catch { return false; }
    }
    const [scheme, saltHex, hashHex] = stored.split(":");
    if (scheme === "scrypt" && saltHex && hashHex) {
        const expected = Buffer.from(hashHex, "hex");
        return equal(expected, await scrypt(password, Buffer.from(saltHex, "hex"), expected.length));
    }
    if (/^[a-f\d]{64}$/i.test(stored)) {
        return equal(Buffer.from(stored, "hex"), createHash("sha256").update(password).digest());
    }
    return false;
}

export const needsRehash = (stored) => !isArgon2id(stored) || !stored.includes(`m=${ARGON2_OPTIONS.memoryCost},t=${ARGON2_OPTIONS.timeCost},p=${ARGON2_OPTIONS.parallelism}`);

// Verified against when the account does not exist, so "no such user" costs the
// same wall-clock time as "wrong password" and cannot be told apart by timing.
let dummy;
export async function verifyAgainstDummy(password) {
    dummy ??= hashPassword(randomBytes(16).toString("hex"));
    await verifyPassword(password, await dummy);
    return false;
}
