// Central, env-overridable limits. Nothing here is a secret.
const int = (value, fallback) => {
    const n = Number.parseInt(value ?? "", 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const ORG_MEMBER_LIMIT = int(process.env.ORG_MEMBER_LIMIT, 50);
export const INVITE_DEFAULT_TTL_HOURS = int(process.env.INVITE_DEFAULT_TTL_HOURS, 24 * 7);
export const INVITE_MAX_TTL_HOURS = int(process.env.INVITE_MAX_TTL_HOURS, 24 * 30);
export const INVITE_MAX_USES = int(process.env.INVITE_MAX_USES, 50);
export const APP_URL = (process.env.APP_URL || "http://localhost:5173").replace(/\/$/, "");

// Email verification (a one-time code sent on registration and on every login).
// Off by default for local development. Read at call time so it can be toggled in tests.
// Turn on in production: REQUIRE_EMAIL_VERIFICATION=true (needs EMAIL_USER and EMAIL_PASS).
export const requireEmailVerification = () => /^(1|true|yes|on)$/i.test(process.env.REQUIRE_EMAIL_VERIFICATION ?? "");
