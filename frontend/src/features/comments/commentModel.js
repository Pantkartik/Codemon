import * as Y from "yjs";

// Inline code comments live in the room document, next to files/history/blame:
//   comments: Y.Map<id, Comment>
//   Comment = { id, file, author, text, color, anchor, createdAt, updatedAt }
// `anchor` is a Yjs relative position into the file's Y.Text, so it follows the code as people edit
// around it, and syncs to every collaborator and into room persistence like any other document data.
//
// Trust: `author` is written by the client, exactly like blame and history entries, so the
// "only the author edits or deletes" rule below is a UI guard, not a security boundary.

export const COMMENT_TRIGGER = "@comment";
export const MAX_COMMENT_LENGTH = 500;
export const DEFAULT_COMMENT_COLOR = "#e0af68";
// Every hue works: label and card use the colour as border and a light tint, never as text.
export const COMMENT_PALETTE = ["#e0af68", "#7aa2f7", "#9ece6a", "#bb9af7", "#f7768e", "#73daca", "#ff9e64", "#7dcfff"];

const HEX = /^#[0-9a-f]{6}$/i;
const ID = /^c[a-z0-9]{6,20}$/;

export const isHexColor = (v) => typeof v === "string" && HEX.test(v);
export const normalizeColor = (v, fallback = DEFAULT_COMMENT_COLOR) => (isHexColor(v) ? v.toLowerCase() : fallback);

/**
 * Length of the trigger the user just finished typing, or 0. `before` is the line text up to
 * the caret. "@comment" must start a word, so emails, "foo@comment" and "@commentary" do not fire.
 */
export function triggerLength(before) {
  if (!before.endsWith(COMMENT_TRIGGER)) return 0;
  const prev = before[before.length - COMMENT_TRIGGER.length - 1];
  return prev === undefined || !/[\w@.]/.test(prev) ? COMMENT_TRIGGER.length : 0;
}

export const cleanText = (text) => String(text ?? "").replace(/\r\n?/g, "\n").trim().slice(0, MAX_COMMENT_LENGTH);

export function newCommentId() {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const mapOf = (ctxOrDoc) => (ctxOrDoc.comments ?? ctxOrDoc.getMap("comments"));
const fileText = (doc, file) => doc.getMap("files").get(file);

/** Relative anchor for `index` in `file`, or null when the file is gone. */
export function anchorAt(doc, file, index) {
  const text = fileText(doc, file);
  if (!text) return null;
  const clamped = Math.max(0, Math.min(index, text.length));
  // assoc -1 binds the anchor to the character on its LEFT. With the default (right) binding, pressing
  // Enter at the end of the commented line inserts the new "\n" before the character the anchor sits
  // on, so the label rode down with the cursor on every Enter and the next line could not be typed on.
  return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, clamped, -1));
}

/** Current index of a comment in its file, or null if the anchor no longer resolves. */
export function resolveIndex(doc, comment) {
  const text = fileText(doc, comment.file);
  if (!text || !comment.anchor) return null;
  try {
    const abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(comment.anchor), doc);
    return abs && abs.type === text ? abs.index : null;
  } catch {
    return null;
  }
}

export function addComment(doc, { file, anchor, text, author, color }) {
  const body = cleanText(text);
  if (!body) return { ok: false, error: "Write something first." };
  if (!author) return { ok: false, error: "You need to be signed in to comment." };
  if (!fileText(doc, file) || !anchor) return { ok: false, error: "That file no longer exists." };
  const now = Date.now();
  const comment = { id: newCommentId(), file, author, text: body, color: normalizeColor(color), anchor, createdAt: now, updatedAt: null };
  doc.transact(() => mapOf(doc).set(comment.id, comment));
  return { ok: true, comment };
}

const isAuthor = (comment, user) => Boolean(user) && comment.author === user;

export function editComment(doc, id, text, user) {
  const map = mapOf(doc);
  const comment = map.get(id);
  if (!comment) return { ok: false, error: "That comment was deleted." };
  if (!isAuthor(comment, user)) return { ok: false, error: "Only the author can edit this comment." };
  const body = cleanText(text);
  if (!body) return { ok: false, error: "A comment cannot be empty. Delete it instead." };
  doc.transact(() => map.set(id, { ...comment, text: body, updatedAt: Date.now() }));
  return { ok: true };
}

export function deleteComment(doc, id, user) {
  const map = mapOf(doc);
  const comment = map.get(id);
  if (!comment) return { ok: true };
  if (!isAuthor(comment, user)) return { ok: false, error: "Only the author can delete this comment." };
  doc.transact(() => map.delete(id));
  return { ok: true };
}

/** Comments for one file, oldest first, skipping malformed entries a peer might have written. */
export function commentsForFile(doc, file) {
  const out = [];
  mapOf(doc).forEach((c) => {
    if (c && ID.test(c.id) && c.file === file && typeof c.author === "string" && typeof c.text === "string") out.push(c);
  });
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/** Changing the setting recolours the author's existing comments, so everyone sees the new colour. */
export function recolorAuthor(doc, author, color) {
  const map = mapOf(doc);
  const next = normalizeColor(color);
  doc.transact(() => map.forEach((c, id) => { if (c?.author === author && c.color !== next) map.set(id, { ...c, color: next }); }));
}

/** Rename support: Y.Text cannot be re-keyed, so moving a file re-anchors its comments in the new text. */
export function moveComments(doc, from, to, newText) {
  const map = mapOf(doc);
  map.forEach((c, id) => {
    if (c?.file !== from) return;
    const index = resolveIndex(doc, c) ?? 0;
    const anchor = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(newText, Math.min(index, newText.length), -1));
    map.set(id, { ...c, file: to, anchor });
  });
}

export function deleteFileComments(doc, file) {
  const map = mapOf(doc);
  map.forEach((c, id) => { if (c?.file === file) map.delete(id); });
}

/** One CSS variable rule per comment. Id and colour are validated, so nothing from a peer reaches the stylesheet unchecked. */
export function commentCss(comments) {
  const rules = [];
  for (const c of comments) {
    if (ID.test(c?.id) && isHexColor(c.color)) rules.push(`.cmt-label.cmt-c-${c.id},.cmt-card.cmt-c-${c.id}{--cc:${c.color}}`);
  }
  return rules.join("\n");
}

/** "just now", "5 min ago", "3 h ago", or a short date for anything older than a week. */
export function timeAgo(ts, now = Date.now(), locale) {
  const t = Number(ts);
  if (!Number.isFinite(t) || t <= 0) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString(locale, { month: "short", day: "numeric" });
}

export const authorInitial = (name) => (String(name ?? "").replace(/^@/, "").trim()[0] || "?").toUpperCase();

export const labelText = (c) => `${String(c.author).replace(/[\r\n]+/g, " ").slice(0, 24)}`;

const storageKey = (user) => `codemon.commentColor:${user}`;
export function loadCommentColor(storage, user) {
  try { return normalizeColor(storage?.getItem(storageKey(user))); } catch { return DEFAULT_COMMENT_COLOR; }
}
export function saveCommentColor(storage, user, color) {
  try { storage?.setItem(storageKey(user), normalizeColor(color)); } catch { /* private mode: setting lasts for the session only */ }
}
