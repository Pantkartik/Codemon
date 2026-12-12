import Icon from "./Icon";

/**
 * variant: default | primary | accent | danger | danger-solid | ghost
 * loading: shows a spinner, keeps the label (so width does not jump), disables clicks and sets aria-busy.
 * state="success": plays the short scale pop and tints the button (used for "Copied").
 */
export default function Button({ variant = "default", size, icon, loading = false, block = false, state, className = "", children, type = "button", disabled, ...rest }) {
  const cls = [
    "ui-btn",
    variant !== "default" && `ui-btn-${variant}`,
    size === "sm" && "ui-btn-sm",
    size === "icon" && "ui-btn-icon",
    block && "ui-btn-block",
    className,
  ].filter(Boolean).join(" ");
  return (
    <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} data-state={state} {...rest}>
      {loading ? <span className="ui-spinner" aria-hidden="true" /> : icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}
