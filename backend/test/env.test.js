import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const backend = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(backend, ".env");

function probe(code, { cwd = os.tmpdir(), env = {} } = {}) {
    const clean = { PATH: process.env.PATH, ...env };
    return spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd, env: clean, encoding: "utf8" });
}

test("backend/.env is loaded regardless of the working directory; real env wins", () => {
    const had = fs.existsSync(envFile);
    const backup = had ? fs.readFileSync(envFile) : null;
    try {
        fs.writeFileSync(envFile, "ENV_PROBE=from-file\nENV_PROBE_2=from-file\n");
        const code = `import "${path.join(backend, "src/env.js")}"; console.log(process.env.ENV_PROBE, process.env.ENV_PROBE_2)`;
        assert.equal(probe(code, { env: { ENV_PROBE_2: "from-env" } }).stdout.trim(), "from-file from-env");
    } finally {
        if (had) fs.writeFileSync(envFile, backup); else fs.rmSync(envFile, { force: true });
    }
});

test("a missing .env is not an error", () => {
    if (fs.existsSync(envFile)) return; // do not disturb a developer's real file
    assert.equal(probe(`import "${path.join(backend, "src/env.js")}"; console.log("ok")`).stdout.trim(), "ok");
});

test("a placeholder DATABASE_URL gives an actionable error", () => {
    const code = `import { getPool } from "${path.join(backend, "src/db/pool.js")}";
        try { getPool() } catch (e) { console.log(e.message) }`;
    const out = probe(code, { env: { DATABASE_URL: "postgresql://postgres:[YOUR-DATABASE-PASSWORD]@db.x.supabase.co:5432/postgres" } }).stdout;
    assert.match(out, /placeholder/);
    assert.doesNotMatch(out, /YOUR-DATABASE-PASSWORD\]@/); // never echo the connection string
});
