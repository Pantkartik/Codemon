import Icon from "./Icon";

/** Inline message with a recovery action, e.g. <Banner tone="danger" action={<Button onClick={retry}>Try again</Button>}>. */
export default function Banner({ tone = "danger", children, action, className = "" }) {
  const icon = tone === "success" ? "check" : tone === "info" ? "info" : "alert";
  return (
    <div className={`ui-banner ${className}`.trim()} data-tone={tone} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={icon} />
      <div>{children}</div>
      {action && <div className="ui-banner-action">{action}</div>}
    </div>
  );
}
