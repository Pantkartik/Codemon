import { colorFor } from "./colors.js";

export const IDLE_MS = 3000; // label hides after this long without input
export const TYPING_MS = 1200; // "typing" state lasts this long after a keystroke

// Escape a value for use inside a double-quoted CSS string.
export function cssString(value, max = 24) {
  return String(value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ")
    .trim()
    .slice(0, max)
    .replace(/[\\"]/g, "\\$&");
}

// Usernames are case-sensitive on the server ("Bob" and "bob" are different accounts).
export const isSelf = (name, selfName) => Boolean(selfName) && String(name) === String(selfName);

const STATES = new Set(["typing", "moving", "idle"]);

/**
 * CSS for every other person's caret and selection. Name comes from awareness (stamped by
 * the server from the access token); colour is derived locally from that name and
 * never read from the wire, so a peer cannot inject CSS or pick a misleading hue.
 * Awareness `activity` ("typing" | "moving" | "idle") selects the label's state.
 */
export function remoteCursorCss(states, selfId, selfName = "") {
  const rules = [];
  states.forEach((state, clientId) => {
    if (clientId === selfId || !state?.user?.name) return;
    // Never label a caret with the viewer's own name: the same account in another
    // tab, or a stale state left by this client's previous connection, is still "me".
    const id = Number(clientId);
    if (!Number.isSafeInteger(id)) return;
    if (isSelf(state.user.name, selfName)) {
      // Keep the caret (dimmed) but suppress the label so App.css cannot draw an empty tag.
      rules.push(`.yRemoteSelectionHead-${id}{opacity:0.55}`, `.yRemoteSelectionHead-${id}::after{content:none}`);
      return;
    }
    const name = cssString(state.user.name);
    if (!name) return;
    const color = colorFor(state.user.name);
    const activity = STATES.has(state.activity) ? state.activity : "idle";
    const text = activity === "typing" ? `${name} \u00b7 typing` : name;
    const opacity = { typing: 1, moving: 0.92, idle: 0 }[activity];
    rules.push(
      `.yRemoteSelection-${id}{background-color:${color}33}`,
      `.yRemoteSelectionHead-${id}{border-color:${color};opacity:${activity === "idle" ? 0.55 : 1}}`,
      `.yRemoteSelectionHead-${id}::after{content:"${text}";background-color:${color};opacity:${opacity}}`,
    );
  });
  return rules.join("\n");
}

/**
 * Where the label sits relative to its caret, given the caret's viewport position
 * and the editor's. Flips below the caret near the top edge and right-aligns near
 * the right edge so the label is never clipped.
 */
export function labelPlacement({ headTop, headLeft, editorRect, nameLength, charWidth = 6.5, pad = 14, labelHeight = 20, gutter = 18 }) {
  const width = Math.min(nameLength, 24) * charWidth + 12;
  return {
    flip: headTop - editorRect.top < labelHeight,
    alignEnd: headLeft + width > editorRect.right - gutter - pad,
  };
}
