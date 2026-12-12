import { colorFor, initials } from "./colors";

// Online collaborators for the current document. `users` = [{ username }].
export default function PresenceBar({ users, self }) {
  return (
    <div className="presence" aria-label={`${users.length} online`}>
      <ul className="presence-stack">
        {users.map((u) => (
          <li
            key={u.username}
            className="presence-avatar"
            style={{ "--presence-color": colorFor(u.username) }}
            title={u.username === self ? `${u.username} (you)` : u.username}
          >
            {initials(u.username)}
          </li>
        ))}
      </ul>
      <span className="presence-count">{users.length} online</span>
    </div>
  );
}
