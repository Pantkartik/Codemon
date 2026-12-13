/** Codemon mark used on the landing page: the same "m" tile as the rest of the app. */
export default function Mark({ size = "md" }) {
  return <span className={`ui-brand-mark${size === "lg" ? " lg" : ""}`} aria-hidden="true">m</span>;
}
