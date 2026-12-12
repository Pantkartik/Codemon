import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import ErrorBoundary from "./ErrorBoundary.js";

const dom = new JSDOM("<!doctype html><div id=root></div>", { url: "http://localhost/" });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });

function setup() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  return { container, root, render: (el) => act(async () => root.render(el)) };
}

test("a render error shows a recoverable message instead of unmounting everything, and Try again recovers", async () => {
  const quiet = console.error; console.error = () => {};
  try {
    let broken = true;
    const Bomb = () => { if (broken) throw new TypeError("Cannot set properties of undefined"); return h("p", null, "tree ok"); };
    const { container, render } = setup();
    await render(h("main", null, h("p", null, "editor stays"), h(ErrorBoundary, { label: "The explorer" }, h(Bomb))));

    assert.match(container.textContent, /editor stays/, "siblings outside the boundary keep rendering");
    assert.match(container.querySelector("[role=alert]").textContent, /The explorer hit a problem/);

    broken = false;
    await act(async () => { [...container.querySelectorAll("button")].find((b) => b.textContent === "Try again").click(); });
    assert.match(container.textContent, /tree ok/);
    assert.equal(container.querySelector("[role=alert]"), null);
  } finally { console.error = quiet; }
});

test("resetKeys clear the error when the room changes", async () => {
  const quiet = console.error; console.error = () => {};
  try {
    const Bomb = ({ fail }) => { if (fail) throw new Error("boom"); return h("p", null, "recovered"); };
    const { container, render } = setup();
    await render(h(ErrorBoundary, { resetKeys: ["room-a"] }, h(Bomb, { fail: true })));
    assert.ok(container.querySelector("[role=alert]"));
    await render(h(ErrorBoundary, { resetKeys: ["room-b"] }, h(Bomb, { fail: false })));
    assert.match(container.textContent, /recovered/);
  } finally { console.error = quiet; }
});
