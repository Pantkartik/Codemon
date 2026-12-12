import Icon from "./Icon";

/** Says what is missing and offers the next step. `action` is a rendered <Button>. */
export default function EmptyState({ icon = "inbox", title, children, action }) {
  return (
    <div className="ui-empty ui-enter">
      <span className="ui-empty-mark"><Icon name={icon} /></span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
