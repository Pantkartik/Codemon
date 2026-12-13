// y-monaco imports Monaco's core API ("monaco-editor/esm/vs/editor/editor.api.js") only to reach a few classes. The
// editor on screen is loaded at runtime from the CDN by @monaco-editor/react, so letting the bundler pull in a second
// copy of Monaco added about 2 MB (gzip 0.5 MB+) to the main script for nothing. vite.config.js aliases that import
// to this file, which hands y-monaco the classes of the Monaco that is actually running (window.monaco).
//
// y-monaco only touches these members while an editor exists (it is constructed after the editor has mounted), so by then
// the CDN copy is loaded. Anything else y-monaco starts using fails loudly here rather than silently.
const live = () => {
  const m = globalThis.monaco;
  if (!m) throw new Error("Monaco is not loaded yet: create the binding only after the editor has mounted.");
  return m;
};

const classProxy = (name) => new Proxy(function MonacoClass() {}, {
  construct: (_target, args) => new (live()[name])(...args),
  get: (_target, key) => live()[name][key],
});

export const Range = classProxy("Range");
export const Selection = classProxy("Selection");
export const SelectionDirection = new Proxy({}, { get: (_target, key) => live().SelectionDirection[key] });
