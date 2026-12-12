import { createElement, useId } from "react";

/** Label + control + hint/error wired together with aria-describedby. Pass `error` to show a message and flag the control. */
export default function Field({ label, hint, error, as: tag = "input", className = "", inputClassName = "", children, ...props }) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const describedBy = [error && errId, hint && hintId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`ui-field ${className}`.trim()}>
      {label && <label className="ui-label" htmlFor={id}>{label}</label>}
      {createElement(tag, { id, className: `ui-input ${inputClassName}`.trim(), "aria-invalid": error ? "true" : undefined, "aria-describedby": describedBy, ...props }, children)}
      {error ? <p id={errId} className="ui-error-text" role="alert">{error}</p> : hint ? <p id={hintId} className="ui-hint">{hint}</p> : null}
    </div>
  );
}
