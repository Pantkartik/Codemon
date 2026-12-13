import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import * as Y from "yjs";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Awareness } from "y-protocols/awareness";
import { MonacoBinding } from "y-monaco";
import { createCommentsController } from "../src/features/comments/commentsController.js";
import { useRemoteCursorStyles } from "../src/features/presence/useRemoteCursorStyles.js";
import "../src/design/tokens.css";
import "../src/app/App.css";
self.MonacoEnvironment = { getWorker: () => new EditorWorker() };
const ydoc = new Y.Doc();
const files = ydoc.getMap("files");
const text = new Y.Text("line1 some code here\nline2 more code\nline3\nline4 tail\n");
files.set("main.js", text);
const model = monaco.editor.createModel("", "plaintext");
const editor = monaco.editor.create(document.getElementById("ed"), { model, theme: "vs-dark", automaticLayout: true, editContext: false });
const awareness = new Awareness(ydoc);
new MonacoBinding(text, model, new Set([editor]), awareness);
awareness.setLocalStateField("user", { name: "kartik" });
const live = { user: "kartik", color: "#7aa2f7" };
const c = createCommentsController({ editor, monaco, ctx: () => ({ ydoc, file: "main.js", ...live }) });
// fake peers: another account, and the SAME account in another tab
const peer = (id, name, idx, activity = "typing") => {
  const rel = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, idx));
  awareness.states.set(id, { user: { name }, activity, selection: { anchor: rel, head: rel } });
  awareness.meta.set(id, { clock: 1, lastUpdated: Date.now() });
  awareness.emit("change", [{ added: [id], updated: [], removed: [] }, "test"]);
};
function Hook() { useRemoteCursorStyles(awareness, editor, "kartik"); return null; }
createRoot(document.createElement("div")).render(React.createElement(Hook));
window.__t = { editor, monaco, ydoc, text, model, c, live, awareness, peer };
