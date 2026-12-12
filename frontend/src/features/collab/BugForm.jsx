import { useState } from "react";
import { BUG_TYPES, SEVERITIES, PRIORITIES } from "./bugOptions";


const EMPTY = { title: "", type: "functional", severity: "medium", steps: "", expected: "", actual: "", environment: "", codeRef: "", priority: "medium", milestoneId: "" };

function Select({ label, value, onChange, options, wide }) {
  return (
    <label className="org-field" style={wide ? undefined : { margin: 0 }}>
      <span className="org-label">{label}</span>
      <select className="org-input" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

/**
 * Used for reporting and for editing. Priority and milestone are triage decisions, so they only appear
 * when `triage` is true (the server rejects them from anyone else regardless).
 */
export default function BugForm({ initial, triage, milestones, submitLabel, onSubmit, onCancel, busy }) {
  const [f, setF] = useState({ ...EMPTY, ...initial, milestoneId: initial?.milestoneId ?? "" });
  const set = (k) => (v) => setF((cur) => ({ ...cur, [k]: typeof v === "string" ? v : v.target.value }));
  const text = (k, label, props = {}) => (
    <label className="org-field">
      <span className="org-label">{label}</span>
      <textarea className="org-input collab-textarea" rows={props.rows ?? 3} value={f[k]} onChange={set(k)} maxLength={props.max} required={props.required} />
    </label>
  );
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      const out = { ...f, milestoneId: f.milestoneId || null };
      if (!triage) { delete out.priority; delete out.milestoneId; }
      onSubmit(out);
    }}>
      <label className="org-field">
        <span className="org-label">Title</span>
        <input className="org-input" value={f.title} onChange={set("title")} required minLength={5} maxLength={120} />
      </label>
      <div className="collab-grid3">
        <Select label="Type" value={f.type} onChange={set("type")} options={BUG_TYPES} wide />
        <Select label="Severity" value={f.severity} onChange={set("severity")} options={SEVERITIES} wide />
        {triage && <Select label="Priority" value={f.priority} onChange={set("priority")} options={PRIORITIES} wide />}
      </div>
      {text("steps", "Steps to reproduce", { rows: 4, max: 4000, required: true })}
      <div className="collab-grid2">
        {text("expected", "Expected result", { max: 2000, required: true })}
        {text("actual", "Actual result", { max: 2000, required: true })}
      </div>
      <div className="collab-grid2">
        <label className="org-field">
          <span className="org-label">Environment (optional)</span>
          <input className="org-input" value={f.environment} onChange={set("environment")} maxLength={500} placeholder="Browser, OS, build" />
        </label>
        <label className="org-field">
          <span className="org-label">File or code reference (optional)</span>
          <input className="org-input" value={f.codeRef} onChange={set("codeRef")} maxLength={300} placeholder="src/app/App.jsx:640" />
        </label>
      </div>
      {triage && (
        <label className="org-field">
          <span className="org-label">Milestone (optional)</span>
          <select className="org-input" value={f.milestoneId} onChange={set("milestoneId")}>
            <option value="">None</option>
            {milestones.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select>
        </label>
      )}
      <div className="org-row">
        <button className="org-btn org-btn-primary" disabled={busy}>{submitLabel}</button>
        {onCancel && <button type="button" className="org-btn" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
