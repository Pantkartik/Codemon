import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
        // cwd is deliberately not backend/
        const cwd = process.cwd();
        process.chdir(os.tmpdir());
        try {
            for (const value of [rel, abs, PEM.replace(/\n/g, "\\n")]) {
                withEnv({ DATABASE_SSL: "", DATABASE_SSL_CA: value }, () => {
                    const ssl = sslConfig(REMOTE);
                    assert.equal(ssl.rejectUnauthorized, true);
                    assert.equal(ssl.ca, PEM);
                });
            }
        } finally { process.chdir(cwd); }
    } finally {
        fs.rmSync(path.join(backend, rel), { force: true });
        fs.rmSync(abs, { force: true });
    }
});

test("a missing CA file fails with the resolved path", () => {
    withEnv({ DATABASE_SSL: "", DATABASE_SSL_CA: "certs/nope.crt" }, () => {
        assert.throws(() => sslConfig(REMOTE), /DATABASE_SSL_CA file not found: .*certs[\\/]nope\.crt/);
    });
});
