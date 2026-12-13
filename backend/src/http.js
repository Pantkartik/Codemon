import { isDatabaseUnavailable, isDatabaseMisconfigured, describeError, describeUnavailable } from "./db/pool.js";
import { AppError, notFound } from "./orgs/errors.js";

const unavailableMessage = (error) => { const why = describeUnavailable(error); return why ? `The database is unavailable: ${why}.` : "The database is unavailable. Try again shortly." };

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Express 4 does not catch async rejections; this adapter does.
export const handler = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then(
    (result) => { if (!res.headersSent) res.json(result ?? { ok: true }); },
    next
);

// Malformed ids are treated as "not found", never as a 500.
export const idParam = (isValidId) => (_req, _res, next, value) => (isValidId(value) ? next() : next(notFound()));

/** Shared error mapping for routers: AppError -> its status, database trouble -> 503, anything else -> 500. */
// eslint-disable-next-line no-unused-vars
export const errorHandler = (label) => (error, _req, res, _next) => {
    if (error instanceof AppError) return res.status(error.status).json({ code: error.code, message: error.message });
    if (error?.type === "entity.parse.failed") return res.status(400).json({ code: "bad_request", message: "Malformed JSON body." });
    if (isDatabaseMisconfigured(error)) {
        console.error(`${label}: database misconfigured: ${describeError(error)}`);
        return res.status(503).json({ code: "unavailable", message: "The server database is not configured correctly." });
    }
    if (isDatabaseUnavailable(error)) {
        console.error(`${label}: database unavailable: ${describeError(error)}`);
        return res.status(503).json({ code: "unavailable", message: unavailableMessage(error) });
    }
    console.error(`${label} error`, error);
    return res.status(500).json({ code: "internal", message: "Something went wrong." });
};
