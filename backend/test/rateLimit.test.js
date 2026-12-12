import test from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter } from "../src/rateLimit.js";

test("blocks after max hits and recovers after the window", () => {
    let t = 0;
    const limiter = createRateLimiter({ windowMs: 1000, max: 2, now: () => t });
    assert.equal(limiter.check("k").allowed, true);
    assert.equal(limiter.check("k").allowed, true);
    const blocked = limiter.check("k");
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterMs, 1000);
    assert.equal(limiter.check("other").allowed, true);
    t = 1001;
    assert.equal(limiter.check("k").allowed, true);
});
