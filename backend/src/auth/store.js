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

export const createSession = ({ userId, refreshToken, expiresAt, userAgent, ipAddress }) => q(
    `insert into sessions (user_id, refresh_token_hash, expires_at, user_agent, ip_address) values ($1, $2, $3, $4, $5)`,
    [userId, sha256(refreshToken), expiresAt, userAgent, ipAddress]
);
export async function findActiveSession(refreshToken, userId) {
    const { rows } = await q(
        `select id from sessions where refresh_token_hash = $1 and user_id = $2 and is_valid and expires_at > now()`,
        [sha256(refreshToken), userId]
    );
    return rows[0] ?? null;
}
export const deleteSession = (refreshToken) => q("delete from sessions where refresh_token_hash = $1", [sha256(refreshToken)]);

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
