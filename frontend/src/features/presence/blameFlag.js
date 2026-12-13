/**
 * Text of the faint "who last touched this line" note shown at the end of the caret's line.
 * Returns null when there is nothing worth showing. Callers pass the viewer's own name:
 * the note must never name the viewer, because while they type it sits right beside their
 * own caret and reads as a label on themselves (it is the culprit behind the "my own name
 * shows in my editor" reports; the remote-caret labels were never the source).
 */
export function blameFlagText(info, selfName, locale) {
  if (!info?.author) return null;
  if (selfName && String(info.author) === String(selfName)) return null;
  const when = new Date(info.timestamp).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  return `    // \u{1F9D1}‍\u{1F4BB} ${info.author} • ${when}`;
}
