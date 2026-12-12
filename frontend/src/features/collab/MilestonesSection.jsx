import { useCallback, useEffect, useState } from "react";
import { canContribute, canManageProject } from "./permissions";
import { useAction } from "./useAction";

function Progress({ progress }) {
  return (
    <div className="collab-progress" role="img" aria-label={`${progress.percent} percent complete, ${progress.done} of ${progress.total} tasks`}>
      <span style={{ width: `${progress.percent}%` }} />
    </div>
  );
}

function Tasks({ api, projectId, milestone, role, locked, onChanged }) {
  const [tasks, setTasks] = useState([]);
  const [title, setTitle] = useState("");
  const { error, setError, run } = useAction();
  const editable = canContribute(role) && !locked && milestone.status === "open";

  const load = useCallback(async () => {
    try { setTasks(await api.tasks(projectId, milestone.id)); } catch (e) { setError(e.message); }
  }, [api, projectId, milestone.id, setError]);
  useEffect(() => { load(); }, [load]);

  const act = (fn) => run(async () => { await fn(); await load(); await onChanged(); });

  return (
    <div className="collab-tasks">
      {error && <p role="alert" className="org-error">{error}</p>}
      {tasks.length === 0 && <p className="org-note" style={{ margin: 0 }}>No tasks yet.</p>}
      <ul>
        {tasks.map((t) => (
          <li key={t.id}>
            <label>
              <input type="checkbox" checked={t.done} disabled={!editable} onChange={(e) => act(() => api.setTaskDone(projectId, milestone.id, t.id, e.target.checked))} />
              <span className={t.done ? "collab-done" : ""}>{t.title}</span>
            </label>
            {editable && <button className="org-btn org-btn-quiet org-btn-danger" onClick={() => act(() => api.deleteTask(projectId, milestone.id, t.id))}>Remove</button>}
          </li>
        ))}
      </ul>
      {editable && (
        <form className="org-row" onSubmit={(e) => { e.preventDefault(); act(async () => { await api.addTask(projectId, milestone.id, title); setTitle(""); }); }}>
          <input className="org-input" aria-label="New task" placeholder="Add a task" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} required />
          <button className="org-btn">Add</button>
        </form>
      )}
    </div>
  );
}

/** Milestones for one project. `locked` is true when the project is archived. */
export default function MilestonesSection({ api, projectId, role, locked, onChanged }) {
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [form, setForm] = useState({ title: "", dueDate: "" });
  const { error, setError, run } = useAction();
  const lead = canManageProject(role) && !locked;

  const load = useCallback(async (after) => {
    try {
      const page = await api.milestones(projectId, { status: "all", cursor: after, limit: 25 });
      setItems((cur) => (after ? [...cur, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setLoaded(true);
    } catch (e) {
      setError(e.message);
    }
  }, [api, projectId, setError]);
  useEffect(() => { load(); }, [load]);

  const act = (fn) => run(async () => { await fn(); await load(); await onChanged?.(); });

  return (
    <section className="org-panel">
      <div className="org-panel-head"><span className="org-panel-title">Milestones</span></div>
      {error && <p role="alert" className="org-error collab-pad">{error}</p>}
      {lead && (
        <form className="org-panel-body org-row" onSubmit={(e) => { e.preventDefault(); act(async () => { await api.createMilestone(projectId, { title: form.title, dueDate: form.dueDate || null }); setForm({ title: "", dueDate: "" }); }); }}>
          <input className="org-input" aria-label="Milestone title" placeholder="New milestone" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required minLength={3} maxLength={80} />
          <input className="org-input collab-date" type="date" aria-label="Due date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
          <button className="org-btn">Create</button>
        </form>
      )}
      {!loaded ? <p className="org-empty">Loading</p> : items.length === 0 ? <p className="org-empty">No milestones yet.</p> : (
        <ul className="collab-milestones">
          {items.map((m) => (
            <li key={m.id}>
              <div className="collab-milestone-head">
                <button className="collab-link" aria-expanded={openId === m.id} onClick={() => setOpenId(openId === m.id ? null : m.id)}>{m.title}</button>
                <span className="org-role">
                  {m.status === "closed" ? "Closed" : m.overdue ? "Overdue" : "Open"}
                  {m.dueDate && ` · due ${m.dueDate}`}
                </span>
              </div>
              <Progress progress={m.progress} />
              <div className="org-note" style={{ margin: "4px 0 0" }}>{m.progress.percent}% &middot; {m.progress.done} of {m.progress.total} tasks</div>
              {openId === m.id && (
                <>
                  <Tasks api={api} projectId={projectId} milestone={m} role={role} locked={locked} onChanged={load} />
                  {lead && (
                    <div className="org-row" style={{ marginTop: 10 }}>
                      {m.status === "open"
                        ? <button className="org-btn" onClick={() => act(() => api.closeMilestone(projectId, m.id))}>Close milestone</button>
                        : <button className="org-btn" onClick={() => act(() => api.reopenMilestone(projectId, m.id))}>Reopen</button>}
                      <button className="org-btn org-btn-danger" onClick={() => window.confirm(`Delete milestone ${m.title} and its tasks?`) && act(() => api.deleteMilestone(projectId, m.id))}>Delete</button>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {cursor && <div className="org-panel-body"><button className="org-btn" onClick={() => load(cursor)}>Load more</button></div>}
    </section>
  );
}
