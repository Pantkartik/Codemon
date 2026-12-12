import { randomBytes, randomUUID, createHmac, hkdfSync } from "node:crypto";
import jwt from "jsonwebtoken";

// Access tokens are short-lived JWTs. Refresh tokens are NOT JWTs: they are 256
// random bits that mean nothing without a database row, so there is nothing to
// forge, nothing to decode, and revocation is a row update.

export const ISSUER = "codemon";
export const AUDIENCE = "codemon-api";
export const ACCESS_TOKEN_TYPE = "at+jwt"; // RFC 9068 media type, stops other JWTs being replayed as access tokens
const ALGORITHMS = ["HS256"]; // pinned: never read from the token header, so "none" and RS/HS confusion are impossible

const positiveInt = (value, fallback) => {
    const n = Number.parseInt(value ?? "", 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const accessTokenTtlSeconds = () => positiveInt(process.env.ACCESS_TOKEN_TTL_SECONDS, 10 * 60);
export const refreshTokenTtlMs = () => positiveInt(process.env.REFRESH_TOKEN_TTL_DAYS, 7) * 24 * 60 * 60 * 1000;
export const sessionMaxAgeMs = () => positiveInt(process.env.SESSION_MAX_AGE_DAYS, 30) * 24 * 60 * 60 * 1000;
/** A just-rotated token is still honoured this long, so two browser tabs refreshing together do not look like theft. */
export const refreshGraceMs = () => positiveInt(process.env.REFRESH_REUSE_GRACE_SECONDS, 10) * 1000;

export const MIN_SECRET_LENGTH = 32;

export function getJwtSecret() {
    const secret = process.env.JWT_SECRET || process.env.JWT_SECRETS;
    if (!secret) {
        const error = new Error("Authentication is not configured: set JWT_SECRET.");
        error.status = 503;
        throw error;
    }
    if (secret.length < MIN_SECRET_LENGTH) {
        const error = new Error(`JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters long.`);
        error.status = 503;
        throw error;
    }
    return secret;
}

export function signAccessToken(user, sessionId) {
    return jwt.sign(
        // userId/username/email stay for the org and socket code that already reads them.
        { userId: user.id, username: user.username, email: user.email, sid: sessionId },
        getJwtSecret(),
        { algorithm: ALGORITHMS[0], expiresIn: accessTokenTtlSeconds(), issuer: ISSUER, audience: AUDIENCE, subject: user.id, jwtid: randomUUID(), header: { typ: ACCESS_TOKEN_TYPE } }
    );
}

/** Throws on anything wrong: signature, algorithm, issuer, audience, type, expiry, missing claims. */
export function verifyAccessToken(token) {
    if (typeof token !== "string" || !token || token.length > 2048) throw new Error("Invalid access token");
    const { header, payload } = jwt.verify(token, getJwtSecret(), {
        algorithms: ALGORITHMS, issuer: ISSUER, audience: AUDIENCE, clockTolerance: 5, complete: true
    });
    if (header.typ !== ACCESS_TOKEN_TYPE) throw new Error("Invalid access token");
    if (!payload.userId || !payload.username || !payload.email || !payload.sid || payload.sub !== payload.userId) {
        throw new Error("Invalid access token");
    }
    return payload;
}

export const newRefreshToken = () => randomBytes(32).toString("base64url");

// Derived, purpose-bound key so the JWT signing secret is never used directly as an HMAC key elsewhere.
const subkey = (label) => Buffer.from(hkdfSync("sha256", getJwtSecret(), "codemon", label, 32));

/** One-time codes are only 6 digits, so a plain hash could be brute-forced offline from a database leak. Keyed hash fixes that. */
export const hashOtp = (email, otp) => createHmac("sha256", subkey("otp")).update(`${email}\0${otp}`).digest("hex");
