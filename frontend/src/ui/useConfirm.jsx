import { useCallback, useRef, useState } from "react";
import { ConfirmDialog } from "./Dialog";

/**
 * Promise-based replacement for window.confirm / window.prompt.
 *   const { confirm, dialog } = useConfirm();
 *   if (await confirm({ title, description, confirmLabel, confirmText })) doIt();
 * Render {dialog} once in the component. Resolves false on cancel, Esc or backdrop click.
 */
export function useConfirm() {
  const [opts, setOpts] = useState(null);
  const [open, setOpen] = useState(false);
  const resolver = useRef(null);

  const settle = useCallback((value) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpen(false);
  }, []);

  const confirm = useCallback((options) => new Promise((resolve) => {
    resolver.current?.(false);
    resolver.current = resolve;
    setOpts(options);
    setOpen(true);
  }), []);

  const dialog = opts && (
    <ConfirmDialog
      open={open}
      title={opts.title}
      description={opts.description}
      confirmLabel={opts.confirmLabel}
      confirmText={opts.confirmText}
      tone={opts.tone}
      onConfirm={() => settle(true)}
      onClose={() => settle(false)}
    />
  );
  return { confirm, dialog };
}
