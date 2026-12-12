import { useCallback, useEffect, useState } from "react";
import "./collab.css";
import { canCreateProject, projectRoleLabel } from "./permissions";
import { useAction } from "./useAction";
import ProjectDetail from "./ProjectDetail";

export default function ProjectsPanel({ api, org, orgMembers, focus }) {
  const [status, setStatus] = useState("active");
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [openId, setOpenId] = useState(focus?.projectId ?? null);
  const [form, setForm] = useState({ name: "", key: "", description: "" });
  const { error, setError, busy, run } = useAction();

  const load = useCallback(async (after) => {
    try {
      const page = await api.projects({ status, cursor: after, limit: 25 });
      setItems((current) => (after ? [...current, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setLoaded(true);
    } catch (e) {
      setError(e.message);
    }
  }, [api, status, setError]);

  useEffect(() => { load(); }, [load]);

  const create = (e) => {
    e.preventDefault();
    run(async () => {
      const project = await api.createProject(form);
      setForm({ name: "", key: "", description: "" });
      setOpenId(project.id);
      await load();
    });
  };

  if (openId) {
    return <ProjectDetail api={api} org={org} orgMembers={orgMembers} projectId={openId} initialBugId={openId === focus?.projectId ? focus.bugId : null} onBack={() => { setOpenId(null); load(); }} />;
  }

  return (
    <>
      <section className="org-panel">
        <div className="org-panel-head">
          <span className="org-panel-title">Projects</span>
          <div className="collab-tabs" role="tablist" aria-label="Project status">
            {["active", "archived"].map((s) => (
              <button key={s} role="tab" aria-selected={status === s} className="collab-tab" onClick={() => { setLoaded(false); setStatus(s); }}>
                {s === "active" ? "Active" : "Archived"}
              </button>
            ))}
          </div>
        </div>
        {error && <p role="alert" className="org-error collab-pad">{error}</p>}
        {!loaded ? <p className="org-empty">Loading</p> : items.length === 0 ? (
          <p className="org-empty">
            {status === "archived" ? "No archived projects." : canCreateProject(org.role)
              ? "No projects yet. Create the first one below." : "You are not on any project yet. A project lead or an admin can add you or your team."}
          </p>
        ) : (
          <table className="org-table">
            <thead><tr><th>Project</th><th>Your role</th><th>Created</th></tr></thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className="collab-row" onClick={() => setOpenId(p.id)}>
                  <td>
                    <button className="collab-link" onClick={(e) => { e.stopPropagation(); setOpenId(p.id); }}>
                      <span className="collab-key">{p.key}</span> {p.name}
                    </button>
                  </td>
                  <td className="org-role">{projectRoleLabel(p.myRole)}</td>
                  <td className="org-role">{new Date(p.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cursor && <div className="org-panel-body"><button className="org-btn" onClick={() => load(cursor)}>Load more</button></div>}
      </section>

      {canCreateProject(org.role) && (
        <form className="org-panel" onSubmit={create}>
          <div className="org-panel-head"><span className="org-panel-title">New project</span></div>
          <div className="org-panel-body">
            <div className="collab-grid">
              <label className="org-field">
                <span className="org-label">Name</span>
                <input className="org-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={3} maxLength={64} />
              </label>
              <label className="org-field">
                <span className="org-label">Key (2-6 letters or digits)</span>
                <input className="org-input" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value.toUpperCase() })} required minLength={2} maxLength={6} pattern="[A-Za-z][A-Za-z0-9]{1,5}" />
              </label>
            </div>
            <label className="org-field">
              <span className="org-label">Description (optional)</span>
              <textarea className="org-input collab-textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={2000} rows={3} />
            </label>
            <button className="org-btn org-btn-primary" disabled={busy}>Create project</button>
            <p className="org-note">You become the project lead. The key will prefix milestones and bug reports and cannot be changed later.</p>
          </div>
        </form>
      )}
    </>
  );
}
