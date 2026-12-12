// File-type icons as inline SVG: one outline plus a small glyph per kind, coloured through design tokens
// (see .file-icon in App.css) so they follow the light and dark themes. No emoji, no icon font.
const OUTLINE = "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5";

const GLYPHS = {
  js: "M10.5 12.5v4a1.5 1.5 0 0 1-3 0M13 17.5c.4.7 1.1 1 1.8 1 1 0 1.7-.5 1.7-1.3 0-1.9-3.4-1-3.4-3 0-.7.6-1.2 1.6-1.2.7 0 1.2.3 1.5.7",
  ts: "M8 12.5h5M10.5 12.5v6M16.5 13a2 2 0 0 0-3 .5c-.6 1.4 3.3 1.3 3 3.3-.2 1.4-2.2 1.7-3.3.5",
  code: "m10 13-2 2.5 2 2.5m4-5 2 2.5-2 2.5",
  html: "m10 13-2 2.5 2 2.5m4-5 2 2.5-2 2.5",
  json: "M10 12.5c-1 0-1.2.6-1.2 1.4v.8c0 .6-.3 1-.8 1.3.5.3.8.7.8 1.3v.8c0 .8.2 1.4 1.2 1.4m4-7c1 0 1.2.6 1.2 1.4v.8c0 .6.3 1 .8 1.3-.5.3-.8.7-.8 1.3v.8c0 .8-.2 1.4-1.2 1.4",
  css: "M10.5 12.5 9.5 18.5m5-6-1 6M8 14.2h8m-8.8 2.6h8",
  text: "M9 13h6M9 15.5h6M9 18h3.5",
  image: "m8 19 2.8-3.5 2 2.2 1.7-2 2 3.3H8ZM9.5 13.2h.01",
  package: "m12 12 3.5 1.8v3.6L12 19.2l-3.5-1.8v-3.6L12 12Zm0 3.7v3.5m0-3.5 3.5-1.9m-3.5 1.9-3.5-1.9",
  config: "M8.5 14h7M8.5 17h7M11 12.5v3M13.5 15.5v3",
  file: "",
};

export default function FileIcon({ kind = "file", className = "" }) {
  const glyph = GLYPHS[kind] ?? "";
  return (
    <svg viewBox="0 0 24 24" className={`ui-icon file-icon ${className}`.trim()} data-kind={kind} aria-hidden="true" focusable="false">
      <path d={OUTLINE} />
      {glyph && <path d={glyph} />}
    </svg>
  );
}
