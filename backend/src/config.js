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
