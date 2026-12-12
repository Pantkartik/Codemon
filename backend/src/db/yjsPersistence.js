import * as Y from "yjs";
import { getPool } from "./pool.js";

const SAVE_DEBOUNCE_MS = 2000;

/**
 * Postgres-backed persistence for y-socket.io (same shape as its LevelDB option).
 *
 * Strategy: store one merged snapshot per document, rewritten on a debounce while
 * people edit, and once more when the last person leaves. Simple and compact.
 * Trade-off: a crash can lose up to SAVE_DEBOUNCE_MS of edits, and every save
 * writes the whole state. Scaling path: append incremental updates to a log table
 * and compact periodically.
 */
export function createYjsPostgresPersistence(db = getPool(), { debounceMs = SAVE_DEBOUNCE_MS } = {}) {
    const timers = new Map();

    async function save(name, ydoc) {
        const state = Buffer.from(Y.encodeStateAsUpdate(ydoc));
        await db.query(
            `insert into yjs_documents (name, state, updated_at) values ($1, $2, now())
             on conflict (name) do update set state = excluded.state, updated_at = now()`,
            [name, state]
        );
    }

    return {
        provider: null,
        async bindState(name, ydoc) {
            const { rows } = await db.query("select state from yjs_documents where name = $1", [name]);
            if (rows[0]) Y.applyUpdate(ydoc, new Uint8Array(rows[0].state), "persistence");
            ydoc.on("update", (_update, origin) => {
                if (origin === "persistence") return;
                clearTimeout(timers.get(name));
                timers.set(name, setTimeout(() => {
                    timers.delete(name);
                    save(name, ydoc).catch((e) => console.error(`persisting ${name} failed:`, e.message));
                }, debounceMs));
            });
        },
        async writeState(name, ydoc) {
            clearTimeout(timers.get(name));
            timers.delete(name);
            await save(name, ydoc);
        },
        dispose() { // cancel pending saves (tests, shutdown after writeState)
            for (const t of timers.values()) clearTimeout(t);
            timers.clear();
        }
    };
}
