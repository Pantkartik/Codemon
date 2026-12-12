import { tooMany } from "./orgs/errors.js";

// Fixed-window limiter. In-memory, therefore per-process: behind multiple
// instances, swap `store` for a Redis-backed implementation with the same shape.
export function createRateLimiter({ windowMs, max, now = () => Date.now() }) {
    const hits = new Map();

    function check(key) {
        const t = now();
        const entry = hits.get(key);
        if (!entry || entry.resetAt <= t) {
            hits.set(key, { count: 1, resetAt: t + windowMs });
        } else if (entry.count >= max) {
            return { allowed: false, retryAfterMs: entry.resetAt - t };
        } else {
            entry.count += 1;
        }
        if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
        return { allowed: true, retryAfterMs: 0 };
    }

    const middleware = (keyFn) => (req, res, next) => {
        const result = check(keyFn(req));
        if (result.allowed) return next();
        res.set("Retry-After", String(Math.ceil(result.retryAfterMs / 1000)));
        const error = tooMany();
        return res.status(error.status).json({ code: error.code, message: error.message });
    };

    return { check, middleware };
}

/**
 * Counts only failures (for lockout), unlike createRateLimiter which counts every
 * request. `blocked(key)` is read-only; call `fail(key)` after a bad attempt and
 * `reset(key)` after a good one. Per-process, like the limiter above.
 */
export function createFailureTracker({ windowMs, max, now = () => Date.now() }) {
    const entries = new Map();
    const live = (key) => {
        const e = entries.get(key);
        if (e && e.resetAt <= now()) { entries.delete(key); return undefined; }
        return e;
    };
    return {
        blocked(key) {
            const e = live(key);
            return e && e.count >= max ? { blocked: true, retryAfterMs: e.resetAt - now() } : { blocked: false, retryAfterMs: 0 };
        },
        fail(key) {
            const e = live(key);
            if (e) e.count += 1; else entries.set(key, { count: 1, resetAt: now() + windowMs });
            if (entries.size > 10_000) for (const k of entries.keys()) live(k);
        },
        reset: (key) => { entries.delete(key); }
    };
}
