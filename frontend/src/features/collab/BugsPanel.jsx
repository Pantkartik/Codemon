import { useCallback, useEffect, useState } from "react";
import BugDetail from "./BugDetail";
import BugForm from "./BugForm";
import { BUG_TYPES, SEVERITIES, statusLabel } from "./bugOptions";
import { canReportBug, canManageProject } from "./permissions";
import { useAction } from "./useAction";

const STATUS_FILTERS = [["active", "Active"], ["all", "All"], ["open", "Open"], ["triaged", "Triaged"], ["in_progress", "In progress"], ["resolved", "Resolved"], ["closed", "Closed"], ["reopened", "Reopened"]];

/** The Bugs tab of a project: filters, the list, reporting, and the detail view. */
export default function BugsPanel({ api, project, initialBugId }) {
  const [filters, setFilters] = useState({ status: "active", severity: "", type: "", mine: "" });
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [openId, setOpenId] = useState(initialBugId ?? null);
  const [reporting, setReporting] = useState(false);
  const [milestones, setMilestones] = useState([]);
  const { error, setError, busy, run } = useAction();
  const locked = project.status === "archived";
  const lead = canManageProject(project.myRole);

  const load = useCallback(async (after) => {
    try {
      const params = { status: filters.status, severity: filters.severity, type: filters.type, cursor: after, limit: 25 };
      if (filters.mine === "reporter") params.reporter = "me";
      if (filters.mine === "resolver") params.resolver = "me";
      const page = await api.bugs(project.id, params);
      setItems((cur) => (after ? [...cur, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setLoaded(true);
    } catch (e) {
      setError(e.message);
    }
  }, [api, project.id, filters, setError]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (lead) api.milestones(project.id, { status: "open", limit: 100 }).then((p) => setMilestones(p.items)).catch(() => {});
  }, [api, project.id, lead]);

  if (openId) {
    return <BugDetail api={api} projectId={project.id} bugId={openId} role={project.myRole} locked={locked} onBack={() => { setOpenId(null); load(); }} />;
  }

  const filter = (key, label, options) => (
    <label className="collab-filter">
      <span className="org-label">{label}</span>
      <select className="org-input collab-inline" value={filters[key]} onChange={(e) => { setLoaded(false); setFilters({ ...filters, [key]: e.target.value }); }}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );

  return (
    <>
      <section className="org-panel">
        <div className="org-panel-head">
          <span className="org-panel-title">Bug reports</span>
          {canReportBug(project.myRole) && !locked && !reporting && <button className="org-btn org-btn-primary" onClick={() => setReporting(true)}>Report a bug</button>}
        </div>
        {reporting && (
          <div className="org-panel-body" style={{ borderBottom: "1px solid var(--org-line)" }}>
            <BugForm
              triage={lead} milestones={milestones} submitLabel="Submit report" busy={busy} onCancel={() => setReporting(false)}
              onSubmit={(input) => run(async () => { const bug = await api.reportBug(project.id, input); setReporting(false); setOpenId(bug.id); })}
            />
          </div>
        )}
        <div className="collab-filters">
          {filter("status", "Status", STATUS_FILTERS)}
          {filter("severity", "Severity", [["", "Any"], ...SEVERITIES])}
          {filter("type", "Type", [["", "Any"], ...BUG_TYPES])}
          {filter("mine", "Involving", [["", "Everyone"], ["reporter", "Reported by me"], ["resolver", "Assigned to me"]])}
        </div>
        {error && <p role="alert" className="org-error collab-pad">{error}</p>}
        {!loaded ? <p className="org-empty">Loading</p> : items.length === 0 ? (
          <p className="org-empty">No bugs match. {canReportBug(project.myRole) ? "Testers, contributors and leads can report one." : ""}</p>
        ) : (
          <table className="org-table">
            <thead><tr><th>Bug</th><th>Status</th><th>Severity</th><th>Resolver</th></tr></thead>
            <tbody>
              {items.map((b) => (
                <tr key={b.id} className="collab-row" onClick={() => setOpenId(b.id)}>
                  <td>
                    <button className="collab-link" onClick={(e) => { e.stopPropagation(); setOpenId(b.id); }}><span className="collab-key">{b.key}</span> {b.title}</button>
                    <div className="org-role">{b.type} &middot; by {b.reporter?.name ?? "former member"}</div>
                  </td>
                  <td><span className="collab-chip" data-status={b.status}>{statusLabel(b.status)}</span></td>
                  <td><span className="collab-chip" data-severity={b.severity}>{b.severity}</span></td>
                  <td className="org-role">{b.resolver ? <span className="collab-chip collab-chip-strong">{b.key} &middot; {b.resolver.name}</span> : "Unassigned"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cursor && <div className="org-panel-body"><button className="org-btn" onClick={() => load(cursor)}>Load more</button></div>}
      </section>
    </>
  );
}
