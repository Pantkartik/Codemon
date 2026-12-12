/** Placeholder bars for content that is loading. Decorative: announced once through the busy region. */
export function Skeleton({ width = "100%", height = 12, style, className = "" }) {
  return <span className={`ui-skeleton ${className}`.trim()} style={{ display: "block", width, height, ...style }} aria-hidden="true" />;
}

export function SkeletonRows({ rows = 3, label = "Loading" }) {
  return (
    <div className="ui-skeleton-rows" role="status" aria-busy="true">
      <span className="ui-sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <Skeleton width={28} height={28} style={{ borderRadius: "50%" }} />
          <div style={{ flex: 1, display: "grid", gap: 8 }}>
            <Skeleton width={`${70 - i * 10}%`} />
            <Skeleton width="40%" height={10} />
          </div>
        </div>
      ))}
    </div>
  );
}
