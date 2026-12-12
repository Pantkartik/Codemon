import "../env.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getPool, closePool, withTransaction } from "./pool.js";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../migrations");
const LOCK_KEY = 727_001; // arbitrary application-wide advisory lock id

/**
 * Applies pending *.sql files in filename order, each in its own transaction.
 * A transaction-scoped advisory lock makes concurrent runs (two instances
 * booting) safe, and works through Supabase's transaction pooler.
 */
export async function runMigrations(db = getPool(), dir = DIR) {
    await db.query(`create table if not exists schema_migrations (
        name text primary key, applied_at timestamptz not null default now())`);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const applied = [];
    for (const file of files) {
        await withTransaction(async (client) => {
            await client.query("select pg_advisory_xact_lock($1)", [LOCK_KEY]);
            const done = await client.query("select 1 from schema_migrations where name = $1", [file]);
            if (done.rowCount) return;
            await client.query(fs.readFileSync(path.join(dir, file), "utf8"));
            await client.query("insert into schema_migrations (name) values ($1)", [file]);
            applied.push(file);
        }, db);
    }
    return applied;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    runMigrations()
        .then((applied) => console.log(applied.length ? `applied: ${applied.join(", ")}` : "database is up to date"))
        .catch((error) => { console.error("migration failed:", error.message); process.exitCode = 1; })
        .finally(closePool);
}
