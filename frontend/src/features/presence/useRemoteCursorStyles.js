import { useEffect } from "react";
import { remoteCursorCss, labelPlacement, isSelf } from "./cursorCss.js";

const HEAD = /yRemoteSelectionHead-(\d+)/;

/**
 * y-monaco tags every remote caret with a per-client class. We generate one rule
 * set per peer from awareness, and after each layout flip any label that would be
 * clipped by the editor's top or right edge (CSS alone cannot know the line).
 */
export function useRemoteCursorStyles(awareness, editor, selfName) {
  useEffect(() => {
    if (!awareness) return undefined;
    const style = document.createElement("style");
    style.dataset.presence = "remote-cursors";
    document.head.appendChild(style);

    const render = () => {
      style.textContent = remoteCursorCss(awareness.getStates(), awareness.clientID, selfName);
    };

    let frame = 0;
    const place = () => {
      frame = 0;
      const root = editor?.getDomNode?.();
      if (!root) return;
      const editorRect = root.getBoundingClientRect();
      root.querySelectorAll('[class*="yRemoteSelectionHead-"]').forEach((el) => {
        const id = HEAD.exec(el.className)?.[1];
        const state = awareness.getStates().get(Number(id));
        const name = state?.user?.name;
        if (!name || isSelf(name, selfName)) return;
        const labelLength = Math.min(name.length, 24) + (state.activity === "typing" ? 9 : 0);
        const r = el.getBoundingClientRect();
        const { flip, alignEnd } = labelPlacement({ headTop: r.top, headLeft: r.left, editorRect, nameLength: labelLength });
        // Caret at the end of its line: put the label beside it, where there is no text to hide.
        // Mid-line (or near the right edge) it stays above the caret as a compact tag.
        const model = editor.getModel?.();
        const hit = editor.getTargetAtClientPoint?.(r.left + 4, r.top + r.height / 2);
        const pos = hit?.position;
        const atLineEnd = Boolean(pos && model && pos.column >= model.getLineMaxColumn(pos.lineNumber));
        el.classList.toggle("presence-inline", atLineEnd && !alignEnd);
        el.classList.toggle("presence-flip", flip);
        el.classList.toggle("presence-align-end", alignEnd);
      });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };

    const onChange = () => { render(); schedule(); };
    render();
    awareness.on("change", onChange);
    const disposables = [
      editor?.onDidScrollChange?.(schedule),
      editor?.onDidChangeModelContent?.(schedule),
      editor?.onDidLayoutChange?.(schedule),
    ];
    return () => {
      awareness.off("change", onChange);
      disposables.forEach((d) => d?.dispose?.());
      if (frame) cancelAnimationFrame(frame);
      style.remove();
    };
  }, [awareness, editor, selfName]);
}
