import { badRequest } from "../orgs/errors.js";

// Control and format characters (zero-width, bidi overrides) except ordinary whitespace.
const HIDDEN_CHARS = /[^\P{C}\n\r\t]/gu;

/** One line of text: trimmed, inner whitespace collapsed. Non-strings become "" so type confusion fails validation. */
export const clean = (value) => (typeof value === "string" ? value : "").trim().replace(/\s+/g, " ");

/** Free text: hidden characters removed, length capped. */
export const cleanText = (value, max, label) => {
    const text = (typeof value === "string" ? value : "").replace(HIDDEN_CHARS, "").trim();
    if (text.length > max) throw badRequest(`${label} must be at most ${max} characters.`);
    return text;
};

/** "YYYY-MM-DD" that is a real calendar date within a sane range, or null for "no date". */
export function parseDate(value, label = "Date") {
    if (value === null || value === "") return null;
    const m = typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    const t = m && Date.UTC(+m[1], +m[2] - 1, +m[3]);
    const d = m && new Date(t);
    if (!m || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3] || +m[1] < 2000 || +m[1] > 2100) {
        throw badRequest(`${label} must be a valid date written YYYY-MM-DD.`);
    }
    return value;
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value) => typeof value === "string" && UUID_SHAPE.test(value);
