import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { sslConfig } from "../src/db/pool.js";

const backend = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const REMOTE = "postgresql://postgres:x@db.example.supabase.co:5432/postgres";
const PEM = "-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----\n";

function withEnv(vars, fn) {
    const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    try { return fn(); } finally {
        for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
}

test("tls is off for localhost, verified for remote hosts", () => {
    withEnv({ DATABASE_SSL: "", DATABASE_SSL_CA: "" }, () => {
        assert.equal(sslConfig("postgresql://postgres@127.0.0.1:5432/db"), false);
        assert.deepEqual(sslConfig(REMOTE), { rejectUnauthorized: true });
    });
});

test("DATABASE_SSL_CA accepts a relative path (resolved against backend/), absolute path, and PEM text", () => {
    const rel = `certs-test-${process.pid}.crt`;
    const abs = path.join(os.tmpdir(), `abs-${process.pid}.crt`);
    fs.writeFileSync(path.join(backend, rel), PEM);
    fs.writeFileSync(abs, PEM);
    try {
        for (const value of [rel, abs, PEM.replace(/\n/g, "\\n")]) {
            // A fresh process that starts in another directory exercises import-time and call-time cwd independence.
            const code = `import { sslConfig } from ${JSON.stringify(path.join(backend, "src/db/pool.js"))};
                process.stdout.write(JSON.stringify(sslConfig(${JSON.stringify(REMOTE)})))`;
            const out = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
                cwd: os.tmpdir(), encoding: "utf8", env: { PATH: process.env.PATH, DATABASE_SSL_CA: value }
            });
            assert.equal(out.status, 0, out.stderr);
            const ssl = JSON.parse(out.stdout);
            assert.equal(ssl.rejectUnauthorized, true);
            assert.equal(ssl.ca, PEM);
        }
    } finally {
        fs.rmSync(path.join(backend, rel), { force: true });
        fs.rmSync(abs, { force: true });
    }
});

test("a path that merely mentions BEGIN CERTIFICATE is still treated as a path; a directory reports why", () => {
    withEnv({ DATABASE_SSL: "", DATABASE_SSL_CA: "certs/BEGIN CERTIFICATE_backup.crt" }, () => {
        assert.throws(() => sslConfig(REMOTE), /file not found: .*BEGIN CERTIFICATE_backup\.crt/);
    });
    withEnv({ DATABASE_SSL: "", DATABASE_SSL_CA: os.tmpdir() }, () => {
        assert.throws(() => sslConfig(REMOTE), /cannot read file \(EISDIR/);
    });
});

test("a missing CA file fails with the resolved path", () => {
    withEnv({ DATABASE_SSL: "", DATABASE_SSL_CA: "certs/nope.crt" }, () => {
        assert.throws(() => sslConfig(REMOTE), /DATABASE_SSL_CA file not found: .*certs[\\/]nope\.crt/);
    });
});
