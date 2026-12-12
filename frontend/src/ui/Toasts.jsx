import { useSyncExternalStore, useState } from "react";
import Icon from "./Icon";
import Button from "./Button";
import { getToasts, subscribe, dismiss } from "./toastStore";

const ICON = { info: "info", success: "check", error: "alert" };

/** Mount once near the root. Errors announce assertively; the rest politely. */
export default function Toasts() {
  const list = useSyncExternalStore(subscribe, getToasts, getToasts);
  const [leaving, setLeaving] = useState(() => new Set());
  const close = (id) => {
    setLeaving((s) => new Set(s).add(id));
    setTimeout(() => { dismiss(id); setLeaving((s) => { const n = new Set(s); n.delete(id); return n; }); }, 150);
  };
  return (
    <div className="ui-toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className="ui-toast" data-tone={t.tone} data-leaving={leaving.has(t.id) || undefined} role={t.tone === "error" ? "alert" : "status"}>
          <Icon name={ICON[t.tone] ?? "info"} />
          <div className="ui-toast-body">{t.message}</div>
          <Button variant="ghost" size="icon" className="ui-toast-close" aria-label="Dismiss notification" onClick={() => close(t.id)}><Icon name="x" /></Button>
        </div>
      ))}
    </div>
  );
}
