import { createHash } from "node:crypto";
import { getPool } from "../db/pool.js";

// Data access for accounts, refresh sessions and one-time codes.
// auth.js owns the rules; this file owns the SQL.

const user = (r) => r && {
    id: r.id, username: r.username, email: r.email, passwordHash: r.password_hash, isVerified: r.is_verified
};
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const q = (text, params) => getPool().query(text, params);

export async function createUser({ username, email, passwordHash, isVerified = false }) {
    const { rows } = await q(
        "insert into users (username, email, password_hash, is_verified) values ($1, $2, $3, $4) returning *",
        [username, email, passwordHash, isVerified]
    );
    return user(rows[0]);
}
export const findUserById = async (id) => user((await q("select * from users where id = $1", [id])).rows[0]);
export const findUserByEmail = async (email) => user((await q("select * from users where email = $1", [email])).rows[0]);
// `requireVerified` follows REQUIRE_EMAIL_VERIFICATION: when verification is off,
// every account is considered active.
export const findActiveUserByUsername = async (username, requireVerified = true) =>
    user((await q("select * from users where username = $1 and (is_verified or not $2)", [username, requireVerified])).rows[0]);
export const findUserByIdentifier = async (identifier) =>
    user((await q("select * from users where email = $1 or username = $2 limit 1", [identifier.toLowerCase(), identifier])).rows[0]);
export const markVerified = (id) => q("update users set is_verified = true, updated_at = now() where id = $1", [id]);
export const setPasswordHash = (id, hash) => q("update users set password_hash = $2, updated_at = now() where id = $1", [id, hash]);
export const deleteUser = (id) => q("delete from users where id = $1", [id]);

// ---- Sessions (one row per signed-in device) ---------------------------------
export async function createSession({ userId, refreshToken, expiresAt, absoluteExpiresAt, userAgent, ipAddress }) {
    const { rows } = await q(
        `insert into sessions (user_id, refresh_token_hash, expires_at, absolute_expires_at, last_used_at, user_agent, ip_address)
         values ($1, $2, $3, $4, now(), $5, $6) returning id`,
        [userId, sha256(refreshToken), expiresAt, absoluteExpiresAt, userAgent?.slice(0, 300) ?? null, ipAddress]
    );
    return rows[0].id;
}

const session = (r) => r && {
    id: r.id, userId: r.user_id, isValid: r.is_valid, expiresAt: r.expires_at, absoluteExpiresAt: r.absolute_expires_at,
    rotatedAt: r.rotated_at, matched: r.matched
};

/**
 * Finds the session a presented refresh token belongs to. `matched` says whether it
 * is the current token or the one just replaced by rotation.
 */
export async function findSessionByRefreshToken(refreshToken) {
    const h = sha256(refreshToken);
    const { rows } = await q(
        `select *, case when refresh_token_hash = $1 then 'current' else 'previous' end as matched
         from sessions where refresh_token_hash = $1 or previous_token_hash = $1 limit 1`,
        [h]
    );
    return session(rows[0]);
}

/**
 * Atomically swaps the token. The `where` clause pins the hash we read, so of two
 * concurrent refreshes with the same token exactly one wins; the loser sees 0 rows.
 */
export async function rotateSession({ id, oldToken, newToken, expiresAt }) {
    const { rowCount } = await q(
        `update sessions set previous_token_hash = refresh_token_hash, refresh_token_hash = $3, rotated_at = now(), last_used_at = now(), expires_at = $4
         where id = $1 and refresh_token_hash = $2 and is_valid`,
        [id, sha256(oldToken), sha256(newToken), expiresAt]
    );
    return rowCount === 1;
}
export const touchSession = (id) => q("update sessions set last_used_at = now() where id = $1", [id]);

export const revokeSession = async (id, reason) =>
    (await q("update sessions set is_valid = false, revoked_at = now(), revoked_reason = $2 where id = $1 and is_valid", [id, reason])).rowCount === 1;
export async function revokeSessionByRefreshToken(refreshToken, reason = "logout") {
    const { rows } = await q(
        `update sessions set is_valid = false, revoked_at = now(), revoked_reason = $2
         where (refresh_token_hash = $1 or previous_token_hash = $1) and is_valid returning id, user_id`,
        [sha256(refreshToken), reason]
    );
    return rows[0] ? { id: rows[0].id, userId: rows[0].user_id } : null;
}
export const revokeAllSessions = async (userId, reason = "logout-all") =>
    (await q("update sessions set is_valid = false, revoked_at = now(), revoked_reason = $2 where user_id = $1 and is_valid", [userId, reason])).rowCount;
export const revokeUserSession = async (userId, id, reason = "revoked") =>
    (await q("update sessions set is_valid = false, revoked_at = now(), revoked_reason = $3 where user_id = $1 and id = $2 and is_valid", [userId, id, reason])).rowCount === 1;
export async function listSessions(userId) {
    const { rows } = await q(
        `select id, user_agent, ip_address, created_at, last_used_at from sessions
         where user_id = $1 and is_valid and expires_at > now() and absolute_expires_at > now() order by last_used_at desc nulls last`,
        [userId]
    );
    return rows.map((r) => ({ id: r.id, userAgent: r.user_agent, ipAddress: r.ip_address, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}
export async function isSessionActive(id) {
    const { rows } = await q("select 1 from sessions where id = $1 and is_valid and expires_at > now() and absolute_expires_at > now()", [id]);
    return rows.length === 1;
}
// Opportunistic cleanup keeps the table small without a scheduler.
export const deleteStaleSessions = () => q("delete from sessions where expires_at < now() - interval '7 days' or absolute_expires_at < now() - interval '7 days' or revoked_at < now() - interval '30 days'");

export const OTP_TTL_MS = 5 * 60 * 1000;
export const sha256Hex = sha256;
export async function latestOtp(email) {
    const { rows } = await q("select * from otps where email = $1 order by created_at desc limit 1", [email]);
    const r = rows[0];
    return r && { id: r.id, otpHash: r.otp_hash, attempts: r.attempts, createdAt: r.created_at };
}
export async function replaceOtp(email, otpHash) {
    await q("delete from otps where email = $1", [email]);
    await q("insert into otps (email, otp_hash) values ($1, $2)", [email, otpHash]);
    // Opportunistic cleanup keeps the table small without a scheduler.
    await q("delete from otps where created_at < now() - interval '1 hour'");
}
export const bumpOtpAttempts = (id) => q("update otps set attempts = attempts + 1 where id = $1", [id]);
export const deleteOtp = (id) => q("delete from otps where id = $1", [id]);
export const deleteOtpsFor = (email) => q("delete from otps where email = $1", [email]);
