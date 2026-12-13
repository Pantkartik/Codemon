import { randomInt, timingSafeEqual } from "node:crypto";
import express from "express";
import nodemailer from "nodemailer";
import { getPool, isDatabaseUnavailable, isDatabaseMisconfigured, describeError, describeUnavailable } from "./src/db/pool.js";
import * as store from "./src/auth/store.js";
import { requireEmailVerification } from "./src/config.js";
import { hashPassword, verifyPassword, verifyAgainstDummy, needsRehash } from "./src/auth/passwords.js";
import {
    getJwtSecret, signAccessToken, verifyAccessToken as verifyToken, newRefreshToken, hashOtp,
    accessTokenTtlSeconds, refreshTokenTtlMs, sessionMaxAgeMs, refreshGraceMs
} from "./src/auth/tokens.js";
import { authEvents } from "./src/auth/events.js";
import { createRateLimiter, createFailureTracker } from "./src/rateLimit.js";

export { authEvents };
export const verifyAccessToken = verifyToken;

const MINUTE = 60_000;
const REFRESH_COOKIE = "refreshToken";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let mailTransport;

// Fails fast with 503 when DATABASE_URL is missing; connectivity errors are mapped
// to 503 where queries run (see handleAuthError).
export async function ensureAuthDatabase() {
    getPool();
}

export async function findUserByUsername(username) {
    const user = await store.findActiveUserByUsername(username, requireEmailVerification());
    return user ? { userId: user.id, username: user.username } : null;
}

const unauthorized = (res, message = "Your session has expired. Sign in again.") => res.status(401).json({ message });

/** Stateless check: signature, algorithm, issuer, audience, type and expiry. No database. */
export function requireAccessToken(req, res, next) {
    const authorization = req.get("authorization") || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token) return res.status(401).json({ message: "Sign in to continue." });
    try {
        req.authUser = verifyToken(token);
        return next();
    } catch {
        return unauthorized(res);
    }
}

/**
 * requireAccessToken plus a lookup that the session behind the token has not been
 * revoked (logout, logout-all, reuse detection). Costs one indexed query, and means
 * signing out takes effect on the very next request instead of at token expiry.
 */
export function requireActiveSession(req, res, next) {
    requireAccessToken(req, res, async (error) => {
        if (error) return next(error);
        try {
            if (!(await store.isSessionActive(req.authUser.sid))) return unauthorized(res);
            return next();
        } catch (dbError) {
            return handleAuthError(res, dbError, "Unable to verify your session.");
        }
    });
}

function getSafeUser(user) {
    return {
        id: user.id,
        username: user.username,
        email: user.email,
        isVerified: user.isVerified
    };
}

function isOtpMatch(savedHash, email, submittedOtp) {
    const expected = Buffer.from(savedHash);
    const actual = Buffer.from(hashOtp(email, submittedOtp));
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function createMailTransport() {
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
        const error = new Error("Email verification is not configured: set EMAIL_USER and EMAIL_PASS.");
        error.status = 503;
        throw error;
    }
    if (!mailTransport) {
        mailTransport = nodemailer.createTransport({
            service: "gmail",
            auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
        });
    }
    return mailTransport;
}

async function sendOtp(email, otp) {
    await createMailTransport().sendMail({
        from: `"Codemon" <${process.env.EMAIL_USER}>`,
        to: email,
        subject: "Your Codemon verification code",
        text: `Your Codemon verification code is ${otp}. It expires in 5 minutes.`,
        html: `<p>Your Codemon verification code is <strong>${otp}</strong>.</p><p>It expires in 5 minutes.</p>`
    });
}

async function issueOtp(email) {
    const previousOtp = await store.latestOtp(email);
    if (previousOtp && Date.now() - previousOtp.createdAt.getTime() < 30_000) {
        const error = new Error("Please wait before requesting another verification code.");
        error.status = 429;
        throw error;
    }
    const otp = randomInt(0, 1_000_000).toString().padStart(6, "0");
    await store.replaceOtp(email, hashOtp(email, otp));
    try {
        await sendOtp(email, otp);
    } catch (error) {
        await store.deleteOtpsFor(email);
        const mailError = new Error("Could not send the verification email. Please try again later.");
        mailError.status = 503;
        mailError.cause = error;
        throw mailError;
    }
}

// SameSite=Strict: the refresh cookie is never sent on cross-site requests, which
// is the main CSRF defence for the one endpoint that trusts a cookie. The app is
// served same-origin (Vercel rewrites, Vite proxy), so Strict costs nothing here.
// Path-scoped so the cookie is not attached to /api/orgs and friends.
const cookieOptions = () => ({
    httpOnly: true,
    secure: process.env.COOKIE_SECURE ? /^(1|true|yes|on)$/i.test(process.env.COOKIE_SECURE) : process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/auth"
});

// One browser profile shares one cookie jar, so a single "refreshToken" cookie would make every
// tab the same user: signing in in tab B would overwrite tab A's cookie and tab A's next refresh
// or reload would silently become B. Browser clients therefore send a per-tab id (X-Tab-Id, kept
// in that tab's sessionStorage) and the cookie is named after it: `rt_<tabId>`. Each tab owns its
// own httpOnly, rotating, revocable session; tabs cannot read or overwrite each other's.
// The tab id is a label, not a secret: the cookie value is what authenticates. Clients that send
// no tab id (curl, scripts, tests) keep the single legacy cookie, which has one session per jar.
const TAB_ID = /^[A-Za-z0-9_-]{16,64}$/;
const tabIdOf = (req) => {
    const id = req.get("x-tab-id");
    return id && TAB_ID.test(id) ? id : null;
};
const refreshCookieName = (req) => {
    const id = tabIdOf(req);
    return id ? `rt_${id}` : REFRESH_COOKIE;
};
const readRefreshCookie = (req) => str(req.cookies?.[refreshCookieName(req)], 1024);
const setRefreshCookie = (req, res, refreshToken, expiresAt) => {
    res.cookie(refreshCookieName(req), refreshToken, { ...cookieOptions(), maxAge: Math.max(0, expiresAt.getTime() - Date.now()) });
    // A tab that now has its own cookie must never fall back to the shared pre-upgrade one.
    if (tabIdOf(req)) res.clearCookie(REFRESH_COOKIE, cookieOptions());
};
const clearRefreshCookie = (req, res) => res.clearCookie(refreshCookieName(req), cookieOptions());

const accessResponse = (user, sessionId) => ({ accessToken: signAccessToken(user, sessionId), expiresIn: accessTokenTtlSeconds(), user: getSafeUser(user) });

async function issueSession(user, res, req) {
    getJwtSecret();
    const refreshToken = newRefreshToken();
    const now = Date.now();
    const absoluteExpiresAt = new Date(now + sessionMaxAgeMs());
    const expiresAt = new Date(Math.min(now + refreshTokenTtlMs(), absoluteExpiresAt.getTime()));
    const sessionId = await store.createSession({
        userId: user.id, refreshToken, expiresAt, absoluteExpiresAt,
        userAgent: req.get("user-agent") || null, ipAddress: req.ip || null
    });
    setRefreshCookie(req, res, refreshToken, expiresAt);
    store.deleteStaleSessions().catch(() => {});
    return accessResponse(user, sessionId);
}

const unavailableMessage = (error) => { const why = describeUnavailable(error); return why ? `The database is unavailable: ${why}.` : "The database is unavailable. Try again shortly." };

function handleAuthError(res, error, message) {
    if (error?.code === "23505") {
        return res.status(409).json({ message: "That username or email is already registered." });
    }
    // Clients get a generic message; the real reason goes to the server log.
    if (isDatabaseMisconfigured(error)) {
        console.error(`[auth] ${message} database misconfigured: ${describeError(error)}`);
        return res.status(503).json({ message: "The server could not sign in to its database. Check DATABASE_URL in backend/.env." });
    }
    if (isDatabaseUnavailable(error)) {
        console.error(`[auth] ${message} database unavailable: ${describeError(error)}`);
        return res.status(503).json({ message: unavailableMessage(error) });
    }
    if (error?.status === 503 || error?.status === 429) {
        // Our own deliberately worded errors (mail not configured, send failed, rate limits).
        console.error(`[auth] ${message} ${error.status}: ${describeError(error)}`);
        return res.status(error.status).json({ message: error.message });
    }
    console.error(`[auth] ${message}`, describeError(error));
    return res.status(500).json({ message });
}

const str = (value, max) => (typeof value === "string" && value.length <= max ? value : "");

/**
 * Builds the auth router. A factory so tests can inject tiny limits and a clock;
 * the default export below uses production limits.
 */
export function createAuthRouter({ limits = {}, now = () => Date.now() } = {}) {
    const router = express.Router();

    // Request-rate caps per client IP (every request counts) ...
    const ipLimit = (windowMs, max) => createRateLimiter({ windowMs, max, now });
    const loginIp = ipLimit(15 * MINUTE, limits.login ?? 30);
    const registerIp = ipLimit(60 * MINUTE, limits.register ?? 10);
    const otpIp = ipLimit(15 * MINUTE, limits.otp ?? 20);
    const refreshIp = ipLimit(15 * MINUTE, limits.refresh ?? 120);
    // ... and lockouts on repeated failures. Keyed on what the caller typed, not on
    // whether the account exists, so the lockout itself reveals nothing.
    const failuresPerClient = createFailureTracker({ windowMs: 15 * MINUTE, max: limits.clientFailures ?? 5, now });
    const failuresPerAccount = createFailureTracker({ windowMs: 15 * MINUTE, max: limits.accountFailures ?? 20, now });
    const otpFailures = createFailureTracker({ windowMs: 15 * MINUTE, max: limits.otpFailures ?? 10, now });

    const tooMany = (res, retryAfterMs) => {
        res.set("Retry-After", String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
        return res.status(429).json({ message: "Too many attempts. Try again later." });
    };
    const byIp = (limiter) => limiter.middleware((req) => req.ip ?? "unknown");

    // CSRF for the endpoints that rely on a cookie (and for every POST, to stop login CSRF).
    // Browsers always send Origin on cross-origin POSTs and Sec-Fetch-Site on modern ones.
    // Requests with neither (curl, server to server) carry no ambient browser cookies to abuse.
    router.use((req, res, next) => {
        if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
        const origin = req.get("origin");
        if (origin) {
            if (!allowedOrigins(req).has(origin)) return res.status(403).json({ message: "Request origin not allowed." });
        } else if (!["same-origin", "none", undefined].includes(req.get("sec-fetch-site"))) {
            return res.status(403).json({ message: "Request origin not allowed." });
        }
        return next();
    });

    router.post("/register", byIp(registerIp), async (req, res) => {
        let createdUser;
        try {
            await ensureAuthDatabase();
            getJwtSecret();
            const username = str(req.body?.username, 64).trim();
            const email = str(req.body?.email, 254).trim().toLowerCase();
            const password = typeof req.body?.password === "string" ? req.body.password : "";
            if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
                return res.status(400).json({ message: "Username must be 3-24 characters using letters, numbers, _ or -." });
            }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({ message: "Enter a valid email address." });
            }
            if (password.length < 8 || password.length > 128) {
                return res.status(400).json({ message: "Password must be between 8 and 128 characters." });
            }

            if (!requireEmailVerification()) {
                // No email step: the account is active and the caller is signed in at once.
                const user = await store.createUser({ username, email, passwordHash: await hashPassword(password), isVerified: true });
                return res.status(201).json({ message: "Account created.", ...(await issueSession(user, res, req)) });
            }

            createdUser = await store.createUser({ username, email, passwordHash: await hashPassword(password) });
            try {
                await issueOtp(email);
            } catch (error) {
                await store.deleteOtpsFor(email);
                await store.deleteUser(createdUser.id);
                throw error;
            }
            return res.status(201).json({ message: "Verification code sent to your email.", requiresOtp: true, email });
        } catch (error) {
            return handleAuthError(res, error, "Unable to create your account.");
        }
    });

    router.post("/login", byIp(loginIp), async (req, res) => {
        try {
            await ensureAuthDatabase();
            const identifier = str(req.body?.identifier, 254).trim();
            const password = str(req.body?.password, 128);
            if (!identifier || !password) {
                return res.status(400).json({ message: "Email/username and password are required." });
            }

            const accountKey = identifier.toLowerCase();
            const clientKey = `${req.ip}|${accountKey}`;
            for (const tracker of [failuresPerClient, failuresPerAccount]) {
                const state = tracker.blocked(tracker === failuresPerClient ? clientKey : accountKey);
                if (state.blocked) return tooMany(res, state.retryAfterMs);
            }

            const user = await store.findUserByIdentifier(identifier);
            // Same work whether or not the account exists: no timing oracle for usernames.
            const passwordOk = user ? await verifyPassword(password, user.passwordHash) : await verifyAgainstDummy(password);
            if (!user || !passwordOk) {
                failuresPerClient.fail(clientKey);
                failuresPerAccount.fail(accountKey);
                return res.status(401).json({ message: "Invalid email/username or password." });
            }
            failuresPerClient.reset(clientKey);
            getJwtSecret();
            if (needsRehash(user.passwordHash)) {
                await store.setPasswordHash(user.id, await hashPassword(password));
            }
            if (!requireEmailVerification()) {
                // Accounts left unverified by earlier attempts are activated on first successful sign-in.
                if (!user.isVerified) {
                    await store.markVerified(user.id);
                    user.isVerified = true;
                }
                return res.status(200).json({ message: "Signed in.", ...(await issueSession(user, res, req)) });
            }
            if (!user.isVerified) {
                await issueOtp(user.email);
                return res.status(200).json({ message: "Verify your email to continue. A code was sent.", requiresOtp: true, email: user.email });
            }

            await issueOtp(user.email);
            return res.status(200).json({ message: "A verification code was sent to your email.", requiresOtp: true, email: user.email });
        } catch (error) {
            return handleAuthError(res, error, "Unable to sign in.");
        }
    });

    router.post("/send-otp", byIp(otpIp), async (req, res) => {
        try {
            await ensureAuthDatabase();
            getJwtSecret();
            const email = str(req.body?.email, 254).trim().toLowerCase();
            if (!email) return res.status(400).json({ message: "Email is required." });
            // Identical answer for known and unknown addresses, sent before any mail work,
            // so neither the status code nor the latency says whether an account exists.
            res.status(200).json({ message: "If an account exists for that email, a new verification code was sent." });
            const user = await store.findUserByEmail(email);
            if (user) await issueOtp(email).catch((error) => console.error(`[auth] Unable to send a verification code: ${describeError(error)}`));
            return undefined;
        } catch (error) {
            return res.headersSent ? undefined : handleAuthError(res, error, "Unable to send a verification code.");
        }
    });

    router.post("/verify-otp", byIp(otpIp), async (req, res) => {
        try {
            await ensureAuthDatabase();
            getJwtSecret();
            const email = str(req.body?.email, 254).trim().toLowerCase();
            const submittedOtp = str(req.body?.otp, 16).trim();
            if (!email || !/^\d{6}$/.test(submittedOtp)) {
                return res.status(400).json({ message: "Enter the 6-digit code sent to your email." });
            }
            const blocked = otpFailures.blocked(email);
            if (blocked.blocked) return tooMany(res, blocked.retryAfterMs);

            const otpRecord = await store.latestOtp(email);
            if (!otpRecord || otpRecord.attempts >= 5 || Date.now() - otpRecord.createdAt.getTime() > store.OTP_TTL_MS) {
                if (otpRecord) await store.deleteOtp(otpRecord.id);
                otpFailures.fail(email);
                return res.status(400).json({ message: "The code is invalid or expired. Request a new one." });
            }
            if (!isOtpMatch(otpRecord.otpHash, email, submittedOtp)) {
                await store.bumpOtpAttempts(otpRecord.id);
                otpFailures.fail(email);
                return res.status(400).json({ message: "The code is incorrect. Check it and try again." });
            }

            const user = await store.findUserByEmail(email);
            if (!user) return res.status(400).json({ message: "The code is invalid or expired. Request a new one." });
            await store.markVerified(user.id);
            user.isVerified = true;
            await store.deleteOtpsFor(email);
            otpFailures.reset(email);
            return res.status(200).json({ message: "Email verified.", ...(await issueSession(user, res, req)) });
        } catch (error) {
            return handleAuthError(res, error, "Unable to verify your email.");
        }
    });

    router.get("/get-me", requireActiveSession, async (req, res) => {
        try {
            const user = await store.findUserById(req.authUser.userId);
            if (!user || (requireEmailVerification() && !user.isVerified)) return res.status(401).json({ message: "Account is not available." });
            return res.status(200).json({ user: getSafeUser(user) });
        } catch (error) {
            return handleAuthError(res, error, "Unable to load your account.");
        }
    });

    // POST, not GET: it changes state (rotates the token), and GET endpoints that act on
    // cookies are what cross-site navigations and <img> tags can trigger.
    router.post("/refresh-token", byIp(refreshIp), async (req, res) => {
        const reject = (message) => { clearRefreshCookie(req, res); return unauthorized(res, message); };
        try {
            await ensureAuthDatabase();
            const presented = readRefreshCookie(req);
            if (!presented) return unauthorized(res, "Sign in to continue.");

            // One retry covers losing a rotation race to a concurrent request with the same token.
            for (let attempt = 0; attempt < 2; attempt += 1) {
                const session = await store.findSessionByRefreshToken(presented);
                if (!session) return reject();
                const t = now();
                if (!session.isValid || session.expiresAt.getTime() <= t || session.absoluteExpiresAt.getTime() <= t) return reject();

                if (session.matched === "previous") {
                    const withinGrace = session.rotatedAt && t - session.rotatedAt.getTime() <= refreshGraceMs();
                    if (!withinGrace) {
                        // A token that was already exchanged came back: it was copied. Kill the whole session
                        // (the thief and the owner both lose it; the owner signs in again, the thief cannot).
                        await store.revokeSession(session.id, "refresh-token-reuse");
                        authEvents.emit("session-revoked", { userId: session.userId, sessionId: session.id });
                        console.warn(`[auth] refresh token reuse detected; revoked session ${session.id} of user ${session.userId}`);
                        return reject();
                    }
                    // Benign race (two tabs). The winner already set the new cookie; just mint an access token.
                    const user = await store.findUserById(session.userId);
                    if (!user || (requireEmailVerification() && !user.isVerified)) return reject("Account is not available.");
                    return res.status(200).json(accessResponse(user, session.id));
                }

                const user = await store.findUserById(session.userId);
                if (!user || (requireEmailVerification() && !user.isVerified)) {
                    await store.revokeSession(session.id, "account-unavailable");
                    return reject("Account is not available.");
                }
                const newToken = newRefreshToken();
                const expiresAt = new Date(Math.min(t + refreshTokenTtlMs(), session.absoluteExpiresAt.getTime()));
                if (await store.rotateSession({ id: session.id, oldToken: presented, newToken, expiresAt })) {
                    setRefreshCookie(req, res, newToken, expiresAt);
                    return res.status(200).json(accessResponse(user, session.id));
                }
            }
            return reject();
        } catch (error) {
            if (error.status === 503 || isDatabaseUnavailable(error) || isDatabaseMisconfigured(error)) return handleAuthError(res, error, "Unable to refresh your session.");
            console.error("[auth] refresh failed:", describeError(error));
            return reject();
        }
    });

    router.post("/logout", async (req, res) => {
        const refreshToken = readRefreshCookie(req);
        clearRefreshCookie(req, res);
        try {
            await ensureAuthDatabase();
            const revoked = refreshToken ? await store.revokeSessionByRefreshToken(refreshToken, "logout") : null;
            if (revoked) authEvents.emit("session-revoked", { userId: revoked.userId, sessionId: revoked.id });
            return res.status(200).json({ message: "Signed out." });
        } catch (error) {
            return handleAuthError(res, error, "Unable to sign out.");
        }
    });

    // Sign out everywhere: revokes every device's refresh token and, because the API checks
    // the session on each request, the access tokens stop working immediately too.
    router.post("/logout-all", requireActiveSession, async (req, res) => {
        try {
            await store.revokeAllSessions(req.authUser.userId, "logout-all");
            authEvents.emit("sessions-revoked", { userId: req.authUser.userId });
            clearRefreshCookie(req, res);
            return res.status(200).json({ message: "Signed out on all devices." });
        } catch (error) {
            return handleAuthError(res, error, "Unable to sign out everywhere.");
        }
    });

    router.get("/sessions", requireActiveSession, async (req, res) => {
        try {
            const sessions = await store.listSessions(req.authUser.userId);
            return res.status(200).json({ sessions: sessions.map((s) => ({ ...s, current: s.id === req.authUser.sid })) });
        } catch (error) {
            return handleAuthError(res, error, "Unable to list your sessions.");
        }
    });

    router.delete("/sessions/:id", requireActiveSession, async (req, res) => {
        try {
            if (!UUID.test(req.params.id)) return res.status(404).json({ message: "Session not found." });
            if (!(await store.revokeUserSession(req.authUser.userId, req.params.id, "revoked-by-user"))) return res.status(404).json({ message: "Session not found." });
            authEvents.emit("session-revoked", { userId: req.authUser.userId, sessionId: req.params.id });
            if (req.params.id === req.authUser.sid) clearRefreshCookie(req, res);
            return res.status(200).json({ message: "Session revoked." });
        } catch (error) {
            return handleAuthError(res, error, "Unable to revoke the session.");
        }
    });

    return router;
}

/** Origins allowed to make state-changing calls: the app's own, plus the configured client origins. */
function allowedOrigins(req) {
    const set = new Set([`${req.protocol}://${req.get("host")}`]);
    for (const value of [process.env.APP_URL, ...(process.env.CLIENT_ORIGIN ?? "").split(",")]) {
        try { if (value?.trim()) set.add(new URL(value.trim()).origin); } catch { /* ignore malformed entries */ }
    }
    if (!process.env.APP_URL) set.add("http://localhost:5173");
    return set;
}

export default createAuthRouter();
