import { useEffect } from "react";

const esc = (value) => String(value).replace(/["\\\n]/g, "");

/**
 * y-monaco tags every remote selection and caret with a per-client CSS class
 * (yRemoteSelection-<clientId>). Awareness carries each peer's name and colour,
 * so we generate one small rule set per peer and keep it in sync.
 */
export function useRemoteCursorStyles(awareness) {
  useEffect(() => {
    if (!awareness) return undefined;
    const style = document.createElement("style");
    style.dataset.presence = "remote-cursors";
    document.head.appendChild(style);

    const render = () => {
      const rules = [];
      awareness.getStates().forEach((state, clientId) => {
        if (clientId === awareness.clientID || !state.user) return;
        const { name, color } = state.user;
        rules.push(
          `.yRemoteSelection-${clientId}{background-color:${color}33}`,
          `.yRemoteSelectionHead-${clientId}{border-color:${color}}`,
          `.yRemoteSelectionHead-${clientId}::after{content:"${esc(name)}";background-color:${color}}`,
        );
      });
      style.textContent = rules.join("\n");
    };

    render();
    awareness.on("change", render);
    return () => {
      awareness.off("change", render);
      style.remove();
    };
  }, [awareness]);
}
