import { Component, createElement as h } from "react";

/**
 * Keeps one failed render from blanking the whole app. Without a boundary React unmounts the entire tree
 * on an uncaught render error, which looks like a black screen and tears down every live connection.
 *
 *   <ErrorBoundary label="The explorer" resetKeys={[roomId]}>…</ErrorBoundary>
 *
 * `fallback` (optional) is a function ({ error, reset }) => node. `resetKeys` clears the error when any
 * of them changes, so navigating away recovers without a reload.
 */
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`${this.props.label ?? "A component"} failed to render:`, error, info?.componentStack);
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prev) {
    if (this.state.error && changed(prev.resetKeys, this.props.resetKeys)) this.reset();
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback({ error, reset: this.reset });
    // createElement rather than JSX keeps this file importable by the plain-Node test runner.
    return h("div", { className: "ui-boundary", role: "alert" },
      h("h2", null, `${this.props.label ?? "This part of the app"} hit a problem`),
      h("p", null, "Your work in the room is safe. You can try again, or reload the page if it keeps happening."),
      h("div", { className: "ui-boundary-actions" },
        h("button", { type: "button", className: "ui-btn ui-btn-primary", onClick: this.reset }, "Try again"),
        h("button", { type: "button", className: "ui-btn", onClick: () => globalThis.location?.reload() }, "Reload page")));
  }
}

const changed = (a = [], b = []) => a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
