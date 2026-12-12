import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./collab.css";
import { createNotificationsApi } from "./api";

const TEXT = {
  mention: (n) => `${n.actor ?? "Someone"} mentioned you on ${n.bugKey}`,
  assignment_approved: (n) => `${n.actor ?? "A lead"} approved you as resolver of ${n.bugKey}`,
  assignment_rejected: (n) => `${n.actor ?? "A lead"} declined your request on ${n.bugKey}`,
};

/** Unread count and a short list of recent in-app notifications. `onOpen` receives the notification clicked. */
export default function NotificationsBell({ getToken, onOpen }) {
  const api = useMemo(() => createNotificationsApi(getToken), [getToken]);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const box = useRef(null);

  const refreshCount = useCallback(() => api.unreadCount().then((r) => setUnread(r.unread)).catch(() => {}), [api]);
  useEffect(() => {
    refreshCount();
    const timer = setInterval(refreshCount, 60_000);
    return () => clearInterval(timer);
  }, [refreshCount]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    try { setItems((await api.list()).items); setError(""); } catch (e) { setError(e.message); }
  };
  const choose = async (n) => {
    setOpen(false);
    if (!n.read) { await api.markRead([n.id]).catch(() => {}); refreshCount(); }
    onOpen(n);
  };
  const markAll = async () => {
    await api.markRead().catch(() => {});
    setItems((cur) => cur.map((n) => ({ ...n, read: true })));
    setUnread(0);
  };

  return (
    <div className="collab-bell" ref={box}>
      <button className="org-btn" aria-haspopup="true" aria-expanded={open} onClick={toggle}>
        Notifications{unread > 0 && <span className="collab-badge" aria-label={`${unread} unread`}>{unread}</span>}
      </button>
      {open && (
        <div className="collab-pop" role="region" aria-label="Notifications">
          <div className="collab-pop-head">
            <span className="org-panel-title">Notifications</span>
            {unread > 0 && <button className="org-btn org-btn-quiet" onClick={markAll}>Mark all read</button>}
          </div>
          {error && <p role="alert" className="org-error collab-pad">{error}</p>}
          {items.length === 0 ? <p className="org-empty">Nothing yet.</p> : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button data-unread={!n.read} onClick={() => choose(n)}>
                    <span>{(TEXT[n.type] ?? (() => n.type))(n)}</span>
                    <span className="org-role">{n.bugTitle} &middot; {new Date(n.createdAt).toLocaleString()}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
