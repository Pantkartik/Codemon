import { colorFor, initials } from "./colors";

const MAX_SHOWN = 4;

// Online collaborators for the current document. `users` = [{ username }].
// Shows an avatar stack (you first), a "+N" overflow and a live count.
export default function PresenceBar({ users, self }) {
  const ordered = [...users].sort((a, b) => (a.username === self ? -1 : b.username === self ? 1 : 0));
  const shown = ordered.slice(0, MAX_SHOWN);
  const extra = ordered.length - shown.length;
  const names = ordered.map((u) => (u.username === self ? `${u.username} (you)` : u.username)).join(", ");
  return (
    <div className="presence" role="group" aria-label={`${users.length} online: ${names}`} title={names} style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <ul className="ui-avatars">
        {shown.map((u, i) => (
          <li key={u.username} className="ui-avatar" data-self={u.username === self || undefined} style={{ "--presence-color": colorFor(u.username), animationDelay: `${i * 50}ms` }} title={u.username === self ? `${u.username} (you)` : u.username}>
            {initials(u.username)}
          </li>
        ))}
        {extra > 0 && <li className="ui-avatar ui-avatar-more" title={`${extra} more`}>+{extra}</li>}
      </ul>
      <span style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>{users.length} online</span>
    </div>
  );
}
