import { badRequest } from "../orgs/errors.js";
import { PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX } from "../config.js";

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Keyset pagination. A cursor is an opaque token naming the last row returned,
// (createdAt, id), so the next page is "everything strictly older". Unlike OFFSET
// it stays correct while rows are inserted and costs the same on every page.
// The token is not a secret and carries no authority: every page is authorized afresh.

export function encodeCursor(row) {
    return Buffer.from(JSON.stringify([row.createdAt.toISOString(), row.id])).toString("base64url");
}

export function decodeCursor(token) {
    if (token === undefined || token === null || token === "") return null;
    try {
        const [iso, id] = JSON.parse(Buffer.from(String(token), "base64url").toString("utf8"));
        const createdAt = new Date(iso);
        if (typeof id !== "string" || !UUID_SHAPE.test(id) || Number.isNaN(createdAt.getTime())) throw new Error("shape");
        return { createdAt, id };
    } catch {
        throw badRequest("Invalid cursor.", "bad_cursor");
    }
}

export function pageSize(value) {
    if (value === undefined || value === null || value === "") return PAGE_SIZE_DEFAULT;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1) throw badRequest("limit must be a positive integer.");
    return Math.min(n, PAGE_SIZE_MAX);
}

/** Splits `limit + 1` fetched rows into a page and the cursor for the next one. */
export function paginate(rows, limit, toRow = (r) => r) {
    const page = rows.slice(0, limit);
    const nextCursor = rows.length > limit ? encodeCursor(toRow(page[page.length - 1])) : null;
    return { page, nextCursor };
}
