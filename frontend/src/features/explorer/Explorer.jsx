import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Banner, EmptyState, Icon } from "../../ui";
import FileIcon from "./FileIcon.jsx";
import { ancestorsOf, parentPath } from "./paths.js";
import { fileKind, findNode, flattenVisible } from "./treeModel.js";
import { loadExpanded, pruneExpanded, saveExpanded } from "./expansionStore.js";

const INDENT = 12;

/**
 * VS Code style explorer for the shared workspace.
 *
 * Presentational and controlled: it owns only view state (expansion, focus, inline editor, menu). Every
 * structural change goes through the `onCreate`, `onRename` and `onDelete` callbacks, which return
 * { ok, error }, so validation and the shared-document transaction live in one place (fileOps.js).
 *
 * Keyboard (ARIA tree): Up/Down move, Right expands or enters, Left collapses or goes to the parent,
 * Home/End jump, Enter or Space opens a file or toggles a folder, F2 renames, Delete removes,
 * Shift+F10 or the Menu key opens the context menu.
 */
export default function Explorer({ roomId, tree, activeFile, canEdit = true, onOpenFile, onCreate, onRename, onDelete }) {
  const [expanded, setExpanded] = useState(() => loadExpanded(roomId));
  const [focused, setFocused] = useState(activeFile ?? "");
  const [editing, setEditing] = useState(null); // { mode: "file" | "folder" | "rename", parent, path? }
  const [menu, setMenu] = useState(null); // { x, y, path }
  const rowRefs = useRef(new Map());
  const treeRef = useRef(null);

  const { root, skipped, conflicts } = tree;

  useEffect(() => { setExpanded(loadExpanded(roomId)); }, [roomId]);
  useEffect(() => { saveExpanded(roomId, expanded); }, [roomId, expanded]);

  // Forget expansion for folders that were deleted or renamed, here or by a collaborator. An empty tree
  // usually means the shared document has not synced yet, so it must not wipe the remembered state.
  useEffect(() => {
    if (root.sorted.length === 0) return;
    setExpanded((prev) => pruneExpanded(prev, (p) => findNode(root, p)?.type === "folder"));
  }, [root]);

  // Opening a file reveals it, like "Reveal in Explorer".
  useEffect(() => {
    if (!activeFile) return;
    setExpanded((prev) => {
      const missing = ancestorsOf(activeFile).filter((p) => !prev.has(p));
      return missing.length ? new Set([...prev, ...missing]) : prev;
    });
    setFocused(activeFile);
  }, [activeFile]);

  const rows = useMemo(() => flattenVisible(root, expanded), [root, expanded]);
  const focusedExists = focused === "" || rows.some((r) => r.node.path === focused);
  const tabStop = focusedExists && focused !== "" ? focused : rows[0]?.node.path;

  const focusRow = useCallback((path) => {
    setFocused(path);
    const row = rowRefs.current.get(path);
    if (row) row.focus(); // already rendered: focus now so a quick next keystroke is not lost
    else requestAnimationFrame(() => rowRefs.current.get(path)?.focus()); // just created: wait for it to render
  }, []);

  const toggle = (path, open) => setExpanded((prev) => {
    const next = new Set(prev);
    const want = open ?? !next.has(path);
    if (want) next.add(path); else next.delete(path);
    return next;
  });

  // Where "New file" and "New folder" land: inside the selected folder, beside the selected file, else the root.
  const targetParent = () => {
    const node = findNode(root, focused);
    if (!node || node.path === "") return "";
    return node.type === "folder" ? node.path : parentPath(node.path);
  };

  const startCreate = (mode, parent = targetParent()) => {
    if (!canEdit) return;
    setMenu(null);
    if (parent) toggle(parent, true);
    setEditing({ mode, parent });
  };
  const startRename = (path = focused) => {
    if (!canEdit || !path) return;
    setMenu(null);
    setEditing({ mode: "rename", path, parent: parentPath(path) });
  };
  const askDelete = (path = focused) => {
    if (!canEdit || !path) return;
    setMenu(null);
    onDelete(path);
  };

  const commitEdit = (name) => {
    const edit = editing;
    const result = edit.mode === "rename" ? onRename(edit.path, name) : onCreate(edit.mode, edit.parent, name);
    if (!result.ok) return result.error;
    setEditing(null);
    if (edit.mode === "folder") { toggle(result.path, true); focusRow(result.path); }
    else focusRow(result.path);
    return null;
  };
  const cancelEdit = () => {
    setEditing(null);
    requestAnimationFrame(() => (rowRefs.current.get(tabStop) ?? treeRef.current)?.focus());
  };

  const onKeyDown = (event) => {
    if (editing || event.target.closest?.("input")) return;
    const index = rows.findIndex((r) => r.node.path === tabStop);
    const row = rows[index];
    const move = (i) => { event.preventDefault(); if (rows[i]) focusRow(rows[i].node.path); };
    switch (event.key) {
      case "ArrowDown": return move(Math.min(index + 1, rows.length - 1));
      case "ArrowUp": return move(Math.max(index - 1, 0));
      case "Home": return move(0);
      case "End": return move(rows.length - 1);
      case "ArrowRight":
        if (row?.node.type === "folder") {
          event.preventDefault();
          if (!expanded.has(row.node.path)) toggle(row.node.path, true);
          else if (row.node.sorted.length) focusRow(row.node.sorted[0].path);
        }
        return;
      case "ArrowLeft":
        if (!row) return;
        event.preventDefault();
        if (row.node.type === "folder" && expanded.has(row.node.path)) toggle(row.node.path, false);
        else if (row.parent) focusRow(row.parent);
        return;
      case "Enter":
      case " ":
        if (!row) return;
        event.preventDefault();
        if (row.node.type === "file") onOpenFile(row.node.path); else toggle(row.node.path);
        return;
      case "F2": event.preventDefault(); return startRename(row?.node.path);
      case "Delete": event.preventDefault(); return askDelete(row?.node.path);
      case "ContextMenu": {
        event.preventDefault();
        const rect = rowRefs.current.get(tabStop)?.getBoundingClientRect();
        return setMenu({ x: rect ? rect.left + 24 : 24, y: rect ? rect.bottom : 24, path: row?.node.path ?? "" });
      }
      default:
        if (event.key === "F10" && event.shiftKey) {
          event.preventDefault();
          const rect = rowRefs.current.get(tabStop)?.getBoundingClientRect();
          setMenu({ x: rect ? rect.left + 24 : 24, y: rect ? rect.bottom : 24, path: row?.node.path ?? "" });
        }
    }
  };

  const openMenu = (event, path) => {
    event.preventDefault();
    event.stopPropagation();
    setFocused(path);
    setMenu({ x: event.clientX, y: event.clientY, path });
  };

  const renderEditor = (parent, level, initial = "", mode = "file", path) => (
    <InlineName
      key={`edit:${mode}:${path ?? parent}`}
      level={level}
      mode={mode}
      initial={initial}
      onCommit={commitEdit}
      onCancel={cancelEdit}
    />
  );

  const renderRows = () => {
    const out = [];
    const editingNew = editing && editing.mode !== "rename" ? editing : null;
    if (editingNew && editingNew.parent === "") out.push(renderEditor("", 0, "", editingNew.mode));
    rows.forEach(({ node, level, parent }) => {
      const isFolder = node.type === "folder";
      const isOpen = isFolder && expanded.has(node.path);
      const renaming = editing?.mode === "rename" && editing.path === node.path;
      if (renaming) out.push(renderEditor(parent, level, node.name, "rename", node.path));
      else out.push(
        <div
          key={node.path}
          ref={(el) => { if (el) rowRefs.current.set(node.path, el); else rowRefs.current.delete(node.path); }}
          role="treeitem"
          aria-level={level + 1}
          aria-expanded={isFolder ? isOpen : undefined}
          aria-selected={!isFolder && node.path === activeFile}
          tabIndex={node.path === tabStop ? 0 : -1}
          data-kind={isFolder ? "folder" : "file"}
          data-focused={node.path === focused || undefined}
          className={`tree-row ${isFolder ? "folder" : "file"}`}
          style={{ paddingLeft: level * INDENT + 6 }}
          title={node.path}
          onClick={() => { setFocused(node.path); isFolder ? toggle(node.path) : onOpenFile(node.path); }}
          onContextMenu={(e) => openMenu(e, node.path)}
          onFocus={() => setFocused(node.path)}
        >
          {isFolder
            ? <Icon name="chevron" className="tree-chevron" data-collapsed={!isOpen} />
            : <span className="tree-chevron-gap" />}
          {isFolder ? <Icon name={isOpen ? "folder-open" : "folder"} className="tree-folder-icon" /> : <FileIcon kind={fileKind(node.name)} />}
          <span className="tree-name">{node.name}</span>
        </div>
      );
      if (editingNew && isFolder && isOpen && editingNew.parent === node.path) out.push(renderEditor(node.path, level + 1, "", editingNew.mode));
    });
    return out;
  };

  const empty = rows.length === 0 && !editing;

  return (
    <div className="explorer" onClick={(e) => { if (e.target === e.currentTarget || e.target === treeRef.current) setFocused(""); }}>
      <div className="ws-panel-head">
        <span className="ws-panel-title">Explorer</span>
        {canEdit && (
          <span className="explorer-tools">
            <button type="button" className="explorer-btn" title="New file" aria-label="New file" onClick={() => startCreate("file")}><Icon name="file-plus" /></button>
            <button type="button" className="explorer-btn" title="New folder" aria-label="New folder" onClick={() => startCreate("folder")}><Icon name="folder-plus" /></button>
            <button type="button" className="explorer-btn" title="Collapse all folders" aria-label="Collapse all folders" onClick={() => setExpanded(new Set())}><Icon name="collapse-all" /></button>
          </span>
        )}
      </div>
      {(skipped.length > 0 || conflicts.length > 0) && (
        <Banner tone="info" className="explorer-note">
          {skipped.length + conflicts.length} {skipped.length + conflicts.length === 1 ? "entry" : "entries"} in this room cannot be shown because the path is invalid or clashes with a folder. Your other files are unaffected.
        </Banner>
      )}
      <div
        className="tree"
        role="tree"
        aria-label="Files and folders"
        aria-readonly={!canEdit || undefined}
        ref={treeRef}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => { if (e.target === e.currentTarget) openMenu(e, ""); }}
      >
        {renderRows()}
        {empty && (
          <EmptyState icon="file" title="No files yet">
            {canEdit ? "Use the buttons above to add a file or a folder." : "Files added by collaborators appear here."}
          </EmptyState>
        )}
      </div>
      {menu && (
        <ContextMenu
          menu={menu}
          node={findNode(root, menu.path)}
          canEdit={canEdit}
          onClose={() => { setMenu(null); requestAnimationFrame(() => rowRefs.current.get(tabStop)?.focus()); }}
          actions={{
            newFile: () => startCreate("file", menu.path === "" ? "" : findNode(root, menu.path)?.type === "folder" ? menu.path : parentPath(menu.path)),
            newFolder: () => startCreate("folder", menu.path === "" ? "" : findNode(root, menu.path)?.type === "folder" ? menu.path : parentPath(menu.path)),
            rename: () => startRename(menu.path),
            remove: () => askDelete(menu.path),
          }}
        />
      )}
    </div>
  );
}

// The single-line name editor shown in place of (or under) a row, as in VS Code.
function InlineName({ level, mode, initial, onCommit, onCancel }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);
  const done = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    input?.focus();
    // Renaming selects the name without its extension, so typing replaces "main" in "main.js".
    const dot = initial.lastIndexOf(".");
    input?.setSelectionRange(0, mode === "rename" && dot > 0 ? dot : initial.length);
  }, [initial, mode]);

  const submit = () => {
    if (done.current) return;
    const err = onCommit(value);
    if (err) setError(err); else done.current = true;
  };

  return (
    <div className="tree-input" style={{ paddingLeft: level * INDENT + 6 }}>
      <input
        ref={inputRef}
        value={value}
        className="ui-input font-mono"
        aria-label={mode === "rename" ? "New name" : mode === "folder" ? "Folder name" : "File name"}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "explorer-name-error" : undefined}
        placeholder={mode === "folder" ? "folder name" : "filename.js"}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => { setValue(e.target.value); setError(null); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") { e.preventDefault(); submit(); }
          if (e.key === "Escape") { e.preventDefault(); done.current = true; onCancel(); }
        }}
        onBlur={() => {
          if (done.current) return;
          // Leaving the field commits a valid name (as VS Code does) and cancels an empty or invalid one.
          if (value.trim() && value !== initial && !onCommit(value)) { done.current = true; return; }
          done.current = true;
          onCancel();
        }}
      />
      {error && <p id="explorer-name-error" className="tree-input-error" role="alert">{error}</p>}
    </div>
  );
}

function ContextMenu({ menu, node, canEdit, actions, onClose }) {
  const ref = useRef(null);
  const isRoot = menu.path === "";
  const items = [
    canEdit && { label: "New file", icon: "file-plus", run: actions.newFile },
    canEdit && { label: "New folder", icon: "folder-plus", run: actions.newFolder },
    canEdit && !isRoot && node && { label: "Rename", hint: "F2", icon: "pencil", run: actions.rename },
    canEdit && !isRoot && node && { label: "Delete", hint: "Del", icon: "trash", run: actions.remove, danger: true },
  ].filter(Boolean);

  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const away = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  if (items.length === 0) return null;
  const onKeyDown = (e) => {
    const buttons = [...ref.current.querySelectorAll("button")];
    const i = buttons.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); buttons[(i + 1) % buttons.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); buttons[(i - 1 + buttons.length) % buttons.length].focus(); }
    else if (e.key === "Tab") { e.preventDefault(); onClose(); }
  };
  // Keep the menu inside the viewport.
  const left = Math.min(menu.x, window.innerWidth - 190);
  const top = Math.min(menu.y, window.innerHeight - items.length * 34 - 16);
  // Portalled to <body>: the sidebar is animated and clips overflow, which would cut a fixed-position menu.
  return createPortal(
    <div ref={ref} className="ui-menu explorer-menu" role="menu" aria-label="File actions" style={{ left, top }} onKeyDown={onKeyDown}>
      {items.map((item) => (
        <button key={item.label} type="button" role="menuitem" className="explorer-menu-item" data-danger={item.danger || undefined} onClick={() => { item.run(); }}>
          <Icon name={item.icon} />
          <span>{item.label}</span>
          {item.hint && <kbd>{item.hint}</kbd>}
        </button>
      ))}
    </div>,
    document.body
  );
}
