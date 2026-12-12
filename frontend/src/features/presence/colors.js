// Collaborator colours. Deterministic per username so a person keeps the same
// colour on every client without any coordination. Muted, accessible on dark.
export const PRESENCE_PALETTE = [
  "#7aa2f7", "#9ece6a", "#e0af68", "#bb9af7", "#7dcfff", "#f7768e", "#73daca", "#ff9e64",
];

export function colorFor(name = "") {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return PRESENCE_PALETTE[hash % PRESENCE_PALETTE.length];
}

export const initials = (name = "") => name.slice(0, 2).toUpperCase();
