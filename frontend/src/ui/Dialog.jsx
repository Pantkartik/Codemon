import { useEffect, useRef, useState, useId } from "react";
import Button from "./Button";
import Field from "./Field";

const EXIT_MS = 250; // matches --dur-standard

/**
 * Modal built on native <dialog>: the browser traps focus, makes the page inert and handles Esc.
 * Closing plays a shorter, ease-in exit before unmounting. `busy` blocks dismissal while a request runs.
 */
export default function Dialog({ open, onClose, title, description, children, actions, busy = false }) {
  const ref = useRef(null);
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState(open ? "open" : "closed");
  const titleId = useId();
  const descId = useId();
  const returnFocus = useRef(null);

  useEffect(() => {
    if (open) {
      returnFocus.current = document.activeElement;
      setMounted(true);
      setState("open");
    } else if (mounted) {
      setState("closing");
      const t = setTimeout(() => { setMounted(false); setState("closed"); returnFocus.current?.focus?.(); }, EXIT_MS);
      return () => clearTimeout(t);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = ref.current;
    if (mounted && el && !el.open) el.showModal();
  }, [mounted]);

  if (!mounted) return null;

  const requestClose = () => { if (!busy) onClose?.(); };

  return (
    <dialog
      ref={ref}
      className="ui-dialog"
      data-state={state}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => { e.preventDefault(); requestClose(); }}
      onClick={(e) => { if (e.target === ref.current) requestClose(); }}
    >
      <div className="ui-dialog-panel">
        <h2 id={titleId} className="ui-dialog-title">{title}</h2>
        {description && <p id={descId} className="ui-dialog-desc">{description}</p>}
        {children}
        {actions && <div className="ui-dialog-actions">{actions}</div>}
      </div>
    </dialog>
  );
}

/**
 * Destructive confirmation. With `confirmText` the user must type it first (used for deleting an organization).
 * onConfirm may be async; the dialog stays open and shows a pending button until it settles.
 */
export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = "Confirm", confirmText, tone = "danger" }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!open) { setTyped(""); setBusy(false); } }, [open]);
  const ready = !confirmText || typed === confirmText;

  const submit = async (e) => {
    e?.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try { await onConfirm(); } finally { setBusy(false); onClose(); }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      busy={busy}
      title={title}
      description={description}
      actions={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={tone === "danger" ? "danger-solid" : "primary"} loading={busy} disabled={!ready} onClick={submit}>{confirmLabel}</Button>
        </>
      )}
    >
      {confirmText && (
        <form onSubmit={submit}>
          <Field label={`Type ${confirmText} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        </form>
      )}
    </Dialog>
  );
}
