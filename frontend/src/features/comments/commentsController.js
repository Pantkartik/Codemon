import { MAX_COMMENT_LENGTH, addComment, anchorAt, commentCss, commentsForFile, deleteComment, editComment, labelText, resolveIndex, timeAgo, authorInitial, triggerLength } from "./commentModel.js";

const ID_CLASS = /\bcmt-i-(c[a-z0-9]+)/;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text; // textContent only: comment text is untrusted
  return node;
}

/**
 * Monaco glue for inline comments (plain DOM, so it has no React lifecycle to fight).
 * Typing "@comment" removes the trigger and opens a composer view zone under that line; saving
 * stores the comment in the room document and shows it as a clickable label at the end of the
 * line; clicking a label opens a card with the text. Everything re-renders from the document, so
 * a peer's new, edited or deleted comment appears without a refresh.
 *
 * `ctx()` returns the live { ydoc, file, user, color } so the controller never holds stale values.
 */
export function createCommentsController({ editor, monaco, ctx, notify = () => {} }) {
  const style = document.createElement("style");
  style.dataset.comments = "colors";
  document.head.appendChild(style);

  let decorations = editor.createDecorationsCollection([]);
  let composer = null; // { zoneId, node, close }
  let card = null; // { id, widget, node }
  let frame = 0;
  let observedMap = null;
  let observedText = null;
  let disposed = false;

  const allComments = () => {
    const { ydoc, file } = ctx();
    return ydoc && file ? commentsForFile(ydoc, file) : [];
  };

  function positionOf(comment) {
    const { ydoc } = ctx();
    const model = editor.getModel();
    const index = resolveIndex(ydoc, comment);
    if (index == null || !model) return null;
    const pos = model.getPositionAt(index);
    return { line: pos.lineNumber, column: model.getLineMaxColumn(pos.lineNumber) };
  }

  function render() {
    frame = 0;
    if (disposed) return;
    const { ydoc, file } = ctx();
    const model = editor.getModel();
    const list = allComments();
    style.textContent = commentCss(list);
    const next = [];
    if (model && ydoc && file) {
      for (const c of list) {
        const p = positionOf(c);
        if (!p) continue;
        next.push({
          range: new monaco.Range(p.line, p.column, p.line, p.column),
          options: {
            showIfCollapsed: true, // Monaco drops injected text on an empty range without this
            // Never grow with typing at the edges: the label is display-only and must not swallow what is typed next to it.
            stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
            after: { content: labelText(c), inlineClassName: `cmt-label cmt-c-${c.id} cmt-i-${c.id}${card?.id === c.id ? " cmt-open" : ""}`, cursorStops: monaco.editor.InjectedTextCursorStops?.None },
          },
        });
      }
    }
    decorations.set(next);
    if (card) {
      const live = list.find((c) => c.id === card.id);
      if (live && card.editing) { /* keep the text being typed */ } else if (live) showCard(live, false); else closeCard(); // deleted by its author, or the file changed
    }
  }
  const schedule = () => { if (!frame && !disposed) frame = requestAnimationFrame(render); };

  // ---- observers: re-bound whenever the open file (hence its Y.Text) changes
  function bind() {
    const { ydoc, file } = ctx();
    const map = ydoc?.getMap("comments") ?? null;
    const text = ydoc && file ? ydoc.getMap("files").get(file) ?? null : null;
    if (map !== observedMap) { observedMap?.unobserve(schedule); map?.observe(schedule); observedMap = map; }
    if (text !== observedText) { observedText?.unobserve(schedule); text?.observe(schedule); observedText = text; }
  }
  function refresh() {
    if (disposed) return;
    bind();
    if (composer && composer.file !== ctx().file) composer.close();
    schedule();
  }

  // ---- composer
  function openComposer(position) {
    closeCard();
    composer?.close();
    const { ydoc, file, user, color } = ctx();
    if (!file || !user) return;
    const model = editor.getModel();
    const anchor = anchorAt(ydoc, file, model.getOffsetAt(position));
    if (!anchor) return;

    const node = el("div", "cmt-composer cmt-c-compose");
    node.style.setProperty("--cc", color);
    const head = el("div", "cmt-head");
    head.append(el("strong", "cmt-author", `@${user}`), el("span", "cmt-muted", " is writing a comment"));
    const input = el("textarea", "cmt-input");
    input.maxLength = MAX_COMMENT_LENGTH;
    input.rows = 3;
    input.placeholder = "Write a comment. Ctrl+Enter saves, Esc cancels.";
    input.setAttribute("aria-label", "Comment");
    const error = el("div", "cmt-error");
    error.setAttribute("role", "alert");
    const actions = el("div", "cmt-actions");
    const save = el("button", "cmt-btn cmt-btn-primary", "Save");
    const cancel = el("button", "cmt-btn", "Cancel");
    save.type = cancel.type = "button";
    actions.append(save, cancel);
    node.append(head, input, error, actions);

    let zoneId;
    const close = () => {
      if (composer?.node !== node) return;
      editor.changeViewZones((acc) => acc.removeZone(zoneId));
      composer = null;
      editor.focus();
    };
    const submit = () => {
      const res = addComment(ydoc, { file, anchor, text: input.value, author: user, color: ctx().color });
      if (!res.ok) { error.textContent = res.error; input.focus(); return; }
      close();
    };
    save.addEventListener("click", submit);
    cancel.addEventListener("click", close);
    node.addEventListener("keydown", (e) => {
      e.stopPropagation(); // keep editor shortcuts out of the box
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
    });

    editor.changeViewZones((acc) => {
      zoneId = acc.addZone({ afterLineNumber: position.lineNumber, heightInPx: 132, domNode: node, suppressMouseDown: true });
    });
    composer = { node, close, file };
    setTimeout(() => input.focus(), 0);
  }

  // ---- card (read, edit, delete)
  function closeCard() {
    if (!card) return;
    editor.removeContentWidget(card.widget);
    card = null;
    schedule();
  }

  function showCard(comment, editing = false) {
    const { user } = ctx();
    const pos = positionOf(comment);
    if (!pos) { closeCard(); return; }
    const prevId = card?.id;
    if (card) editor.removeContentWidget(card.widget);

    const node = el("div", `cmt-card cmt-c-${comment.id}`);
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", `Comment by ${comment.author}`);
    const head = el("div", "cmt-head");
    const avatar = el("span", "cmt-avatar", authorInitial(comment.author));
    avatar.setAttribute("aria-hidden", "true");
    const who = el("div", "cmt-who");
    who.append(el("strong", "cmt-author", comment.author));
    const stamp = comment.updatedAt || comment.createdAt;
    const when = el("time", "cmt-muted cmt-when", `${comment.updatedAt ? "edited " : ""}${timeAgo(stamp)}`);
    when.dateTime = new Date(stamp).toISOString();
    when.title = `${comment.updatedAt ? "Edited" : "Posted"} ${new Date(stamp).toLocaleString()}`;
    who.append(when);
    const x = el("button", "cmt-x", "\u00d7");
    x.type = "button"; x.setAttribute("aria-label", "Close comment");
    x.addEventListener("click", closeCard);
    head.append(avatar, who, x);
    node.append(head);

    if (editing) {
      const input = el("textarea", "cmt-input");
      input.value = comment.text; input.maxLength = MAX_COMMENT_LENGTH; input.rows = 3;
      input.setAttribute("aria-label", "Edit comment");
      const error = el("div", "cmt-error"); error.setAttribute("role", "alert");
      const actions = el("div", "cmt-actions");
      const save = el("button", "cmt-btn cmt-btn-primary", "Save");
      const cancel = el("button", "cmt-btn", "Cancel");
      save.type = cancel.type = "button";
      const submit = () => {
        const res = editComment(ctx().ydoc, comment.id, input.value, user);
        if (!res.ok) { error.textContent = res.error; return; }
        card.editing = false;
      };
      save.addEventListener("click", submit);
      cancel.addEventListener("click", () => { card.editing = false; schedule(); showCard(comment, false); });
      node.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); showCard(comment, false); }
        else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
      });
      actions.append(save, cancel);
      node.append(input, error, actions);
      setTimeout(() => input.focus(), 0);
    } else {
      node.append(el("p", "cmt-text", comment.text));
      if (comment.author === user) {
        const actions = el("div", "cmt-actions cmt-actions-end");
        const edit = el("button", "cmt-btn", "Edit");
        const del = el("button", "cmt-btn cmt-btn-danger", "Delete");
        edit.type = del.type = "button";
        edit.addEventListener("click", () => showCard(comment, true));
        del.addEventListener("click", () => {
          const res = deleteComment(ctx().ydoc, comment.id, user);
          if (!res.ok) notify(res.error);
        });
        actions.append(edit, del);
        node.append(actions);
      }
      node.addEventListener("keydown", (e) => { if (e.key === "Escape") closeCard(); });
    }

    const widget = {
      getId: () => "codemon.comment.card",
      getDomNode: () => node,
      getPosition: () => ({
        position: { lineNumber: pos.line, column: pos.column },
        preference: [monaco.editor.ContentWidgetPositionPreference.BELOW, monaco.editor.ContentWidgetPositionPreference.ABOVE],
      }),
      allowEditorOverflow: true,
    };
    editor.addContentWidget(widget);
    card = { id: comment.id, widget, node, editing };
    if (prevId !== comment.id) schedule(); // marks the open comment's label
  }

  // ---- editor events
  const disposables = [
    // onDidType fires for characters the local user typed, never for remote edits or paste,
    // so a collaborator typing "@comment" cannot open a box on someone else's screen.
    editor.onDidType((char) => {
      if (char !== "t") return;
      const pos = editor.getPosition();
      const model = editor.getModel();
      if (!pos || !model || !ctx().user) return;
      const before = model.getValueInRange({ startLineNumber: pos.lineNumber, startColumn: 1, endLineNumber: pos.lineNumber, endColumn: pos.column });
      const n = triggerLength(before);
      if (!n) return;
      const start = { lineNumber: pos.lineNumber, column: pos.column - n };
      editor.executeEdits("codemon-comment", [{ range: new monaco.Range(start.lineNumber, start.column, pos.lineNumber, pos.column), text: "" }]);
      openComposer(start);
    }),
    editor.onMouseDown((e) => {
      const target = e.event?.target;
      const hit = target?.closest?.('[class*="cmt-i-"]');
      const id = hit && ID_CLASS.exec(hit.className)?.[1];
      if (id) {
        const comment = allComments().find((c) => c.id === id);
        if (comment) { if (card?.id === id) closeCard(); else showCard(comment); }
      } else if (card && !card.node.contains(target)) closeCard();
    }),
    editor.onDidChangeModel(refresh),
    editor.onDidChangeModelContent(schedule),
    editor.onDidScrollChange(() => { if (card && !card.editing) closeCard(); }),
  ];

  refresh();

  return {
    refresh,
    dispose() {
      disposed = true;
      disposables.forEach((d) => d.dispose());
      composer?.close();
      closeCard();
      decorations.clear();
      observedMap?.unobserve(schedule);
      observedText?.unobserve(schedule);
      if (frame) cancelAnimationFrame(frame);
      style.remove();
    },
  };
}
