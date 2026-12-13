import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "../../ui";
import { COMMENT_PALETTE } from "./commentModel";

/** Per-user comment colour: a few swatches plus any custom colour. Saved on this device and applied to the user's comments. */
export default function CommentColorPicker({ color, onChange }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!root.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  return (
    <div className="cmt-picker" ref={root}>
      <Button size="sm" aria-expanded={open} aria-haspopup="dialog" title="Colour of the comments you write" onClick={() => setOpen(!open)}>
        <Icon name="comment" />
        <span className="cmt-swatch-dot" style={{ background: color }} aria-hidden="true" />
        <span className="ui-hide-sm">Comments</span>
      </Button>
      {open && (
        <div className="ui-menu cmt-picker-pop" role="dialog" aria-label="Comment colour">
          <p className="cmt-picker-hint">Colour of your inline comments. Type <code>@comment</code> in the editor to add one.</p>
          <div className="cmt-swatches">
            {COMMENT_PALETTE.map((c) => (
              <button key={c} type="button" className="cmt-swatch" style={{ background: c }} aria-label={`Use ${c}`} aria-pressed={c === color} onClick={() => onChange(c)} />
            ))}
          </div>
          <label className="cmt-custom">
            <span>Custom</span>
            <input type="color" value={color} onChange={(e) => onChange(e.target.value)} aria-label="Custom comment colour" />
          </label>
        </div>
      )}
    </div>
  );
}
