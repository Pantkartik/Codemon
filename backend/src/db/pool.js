import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

let pool;

const BACKEND_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function readCa(value) {
    // PEM text; newlines may be written as literal \n so it fits on one .env line.
    if (/-----BEGIN CERTIFICATE-----/.test(value) && /-----END CERTIFICATE-----/.test(value)) return value.replace(/\\n/g, "\n");
    // A relative path means relative to backend/, so it works from any directory.
    const file = path.resolve(BACKEND_DIR, value.replace(/^~(?=\/|$)/, os.homedir()));
    try {
        return fs.readFileSync(file, "utf8");
    } catch (cause) {
        const reason = cause.code === "ENOENT" ? "file not found" : `cannot read file (${cause.code ?? "error"}: ${cause.message})`;
        const error = new Error(`DATABASE_SSL_CA ${reason}: ${file}`);
        error.status = 503;
        throw error;
    }
}

export function sslConfig(url) {
    const mode = (process.env.DATABASE_SSL || "").toLowerCase();
    const local = /@(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url) || !url.includes("@");
    if (mode === "disable" || (!mode && local)) return false;
    if (mode === "no-verify") return { rejectUnauthorized: false };
    // Default: verify the server certificate. Supabase signs with its own CA;
    // download it from the dashboard and pass it as DATABASE_SSL_CA (PEM text or a file path).
    const ca = process.env.DATABASE_SSL_CA;
    if (!ca) return { rejectUnauthorized: true };
    return { rejectUnauthorized: true, ca: readCa(ca) };
}

export function getPool() {
    if (pool) return pool;
    const url = process.env.DATABASE_URL;
    if (!url) {
        const error = new Error("Database is not configured: set DATABASE_URL in backend/.env (see .env.example).");
        error.status = 503;
        error.code = "DB_CONFIG";
        throw error;
    }
    if (/\[YOUR-DATABASE-PASSWORD\]|<project-ref>|<password>/.test(url)) {
        const error = new Error("DATABASE_URL still contains a placeholder. Replace [YOUR-DATABASE-PASSWORD] and <project-ref> with your real values in backend/.env.");
        error.status = 503;
        error.code = "DB_CONFIG";
        throw error;
    }
    pool = new pg.Pool({
        connectionString: url,
        ssl: sslConfig(url),
        // Serverless (Vercel) runs many short-lived instances, each with its own pool; with a pooler in front
        // (Supabase port 6543) one connection per instance is plenty and avoids exhausting the pooler's limit.
        max: Number(process.env.DATABASE_POOL_MAX) || (process.env.VERCEL ? 1 : 10),
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 30_000
    });
    // An idle client erroring (network blip, failover) must not crash the process.
    pool.on("error", (error) => console.error("postgres pool error:", error.message));
    return pool;
}

export async function closePool() {
    if (pool) await pool.end();
    pool = undefined;
}

const UNAVAILABLE = new Set(["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "57P01", "57P03", "08006", "08001"]);

// Connectivity problems only. Deliberately NOT keyed on `status === 503`: other
// subsystems (for example the mailer) also use 503, and treating them as
// database outages hides the real cause.
export const isDatabaseUnavailable = (error) =>
    UNAVAILABLE.has(error?.code) || /timeout exceeded when trying to connect|self[- ]signed certificate|unable to verify the first certificate|certificate has expired/i.test(error?.message ?? "");

/**
 * Why the database cannot be reached, as a short client-safe phrase (never host names or credentials).
 * "unavailable" alone sent people to wait when the cause was permanent, such as an untrusted TLS certificate
 * (Supabase signs with its own CA) or an IPv6-only host that Vercel cannot reach.
 */
export function describeUnavailable(error) {
    const text = `${error?.code ?? ""} ${error?.message ?? ""}`;
    if (/self[- ]signed certificate|unable to verify|certificate|SELF_SIGNED|UNABLE_TO_VERIFY|CERT_/i.test(text)) return "its TLS certificate is not trusted; set DATABASE_SSL_CA or DATABASE_SSL=no-verify";
    if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH/.test(text)) return "its host cannot be resolved or reached (IPv6-only direct hosts fail on Vercel; use the Supabase pooler host)";
    if (/ETIMEDOUT|timeout exceeded/i.test(text)) return "the connection timed out";
    if (/ECONNREFUSED|ECONNRESET/.test(text)) return "the connection was refused or reset (check the host and port)";
    return null;
}

// Wrong credentials or database name are configuration problems, not outages.
const DB_AUTH_CODES = new Set(["28P01", "28000", "3D000"]);
export const isDatabaseMisconfigured = (error) =>
    error?.code === "DB_CONFIG" || DB_AUTH_CODES.has(error?.code) ||
    /password authentication failed|tenant or user not found|SCRAM|no pg_hba\.conf entry/i.test(error?.message ?? "");

// Safe to log: error code and message only. pg errors never include the connection string.
export const describeError = (error) =>
    `${error?.code ?? "no-code"}: ${error?.message ?? String(error)}${error?.cause ? ` (cause ${error.cause.code ?? "no-code"}: ${error.cause.message})` : ""}`;

// Runs `fn(client)` inside a transaction. Rolls back on any error.
export async function withTransaction(fn, db = getPool()) {
    const client = await db.connect();
    try {
        await client.query("begin");
        const result = await fn(client);
        await client.query("commit");
        return result;
    } catch (error) {
        await client.query("rollback").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}
