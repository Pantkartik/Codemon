import { getPool, describeError } from "./db/pool.js";

const PLACEHOLDER = /replace-with|your-|<project-ref>|\[YOUR-DATABASE-PASSWORD\]|changeme|change-me/i;

/** Configuration problems that make the server unusable. Pure: takes an env object. */
export function configProblems(env = process.env) {
    const problems = [];
    const secret = env.JWT_SECRET || env.JWT_SECRETS || "";
    if (!secret) {
        problems.push("JWT_SECRET is not set. Generate one:  node -e \"console.log(require('crypto').randomBytes(48).toString('base64url'))\"");
    } else if (secret.length < 32) {
        problems.push("JWT_SECRET must be at least 32 characters long.");
    } else if (PLACEHOLDER.test(secret)) {
        problems.push("JWT_SECRET still contains the example placeholder. Replace it with a random value (see the command above).");
    } else if (new Set(secret).size < 12) {
        // Length alone is not strength: "aaaa...a" is 40 characters. A random 32+ byte value has far more distinct characters.
        problems.push("JWT_SECRET looks guessable (too few distinct characters). Replace it with a random value (see the command above).");
    }
    if (!env.DATABASE_URL) {
        problems.push("DATABASE_URL is not set (see backend/.env.example).");
    } else if (PLACEHOLDER.test(env.DATABASE_URL)) {
        problems.push("DATABASE_URL still contains a placeholder. Put your real connection string in backend/.env.");
    }
    return problems;
}

/** Exits with a readable message instead of failing later with opaque 500s. */
export function assertConfig(env = process.env, exit = (code) => process.exit(code)) {
    const problems = configProblems(env);
    if (!problems.length) return;
    console.error("\nCodemon cannot start. Fix backend/.env:\n" + problems.map((p) => `  - ${p}`).join("\n") + "\n");
    exit(1);
}

/** Non-fatal connectivity report so the first log lines say whether the database works. */
export async function reportDatabase(db = getPool(), log = console) {
    try {
        const { rows } = await db.query("select current_user as u, to_regclass('public.users') as users");
        if (rows[0].users) log.log(`Database connected as ${rows[0].u}.`);
        else log.error("Database connected, but tables are missing. Run: npm run migrate");
    } catch (error) {
        log.error(`Database check failed: ${describeError(error)}`);
    }
}
