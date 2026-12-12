import { useCallback, useEffect, useState } from "react";
import { describeEvent } from "./events";
import { useAction } from "./useAction";
import { CATEGORIES, eventParams, groupByDay, scheduleOf } from "./timelineModel";

const EMPTY = { category: "all", actorId: "", from: "", to: "" };

/** The project timeline: milestone schedule on top, then the full history grouped by day with filters. */
export default function TimelinePanel({ api, projectId, orgMembers }) {
  const [filters, setFilters] = useState(EMPTY);
  const [events, setEvents] = useState({ items: [], nextCursor: null });
  const [loaded, setLoaded] = useState(false);
  const [milestones, setMilestones] = useState([]);
  const { error, setError, busy, run } = useAction();

  const load = useCallback(async () => {
    try {
      const page = await api.projectEvents(projectId, eventParams(filters, { limit: 30 }));
      setEvents(page);
      setLoaded(true);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }, [api, projectId, filters, setError]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.milestones(projectId, { status: "all", limit: 100 }).then((p) => setMilestones(scheduleOf(p.items))).catch(() => {});
  }, [api, projectId]);

  const older = () => run(async () => {
    const more = await api.projectEvents(projectId, eventParams(filters, { limit: 30, before: events.nextCursor }));
    setEvents((cur) => ({ items: [...cur.items, ...more.items], nextCursor: more.nextCursor }));
  });
  const set = (key) => (e) => { setLoaded(false); setFilters({ ...filters, [key]: e.target.value }); };
  const filtered = JSON.stringify(filters) !== JSON.stringify(EMPTY);

  return (
    <>
      <section className="org-panel">
        <div className="org-panel-head"><span className="org-panel-title">Schedule</span></div>
        {milestones.length === 0 ? <p className="org-empty">No milestones yet.</p> : (
          <ol className="collab-schedule">
            {milestones.map((m) => (
              <li key={m.id} data-state={m.status === "closed" ? "closed" : m.overdue ? "overdue" : "open"}>
                <span className="collab-schedule-date">{m.dueDate ?? "No date"}</span>
                <span className="collab-schedule-title">{m.title}</span>
                <span className="org-role">{m.status === "closed" ? "Closed" : m.overdue ? "Overdue" : "Open"} &middot; {m.progress.percent}%</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="org-panel">
        <div className="org-panel-head"><span className="org-panel-title">History</span></div>
        <div className="org-panel-body collab-filters">
          <label><span className="org-label">Show</span>
            <select className="org-input" value={filters.category} onChange={set("category")}>
              {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label><span className="org-label">Person</span>
            <select className="org-input" value={filters.actorId} onChange={set("actorId")}>
              <option value="">Anyone</option>
              {orgMembers.map((m) => <option key={m.userId} value={m.userId}>{m.username}</option>)}
            </select>
          </label>
          <label><span className="org-label">From</span><input className="org-input collab-date" type="date" value={filters.from} max={filters.to || undefined} onChange={set("from")} /></label>
          <label><span className="org-label">To</span><input className="org-input collab-date" type="date" value={filters.to} min={filters.from || undefined} onChange={set("to")} /></label>
          {filtered && <button className="org-btn org-btn-quiet" onClick={() => { setLoaded(false); setFilters(EMPTY); }}>Clear</button>}
        </div>
        {error && <p role="alert" className="org-error collab-pad">{error}</p>}
        {loaded && events.items.length === 0 && <p className="org-empty">{filtered ? "Nothing matches these filters." : "No activity yet."}</p>}
        {groupByDay(events.items).map((g) => (
          <div key={g.day} className="collab-day">
            <div className="collab-day-head">{g.day} <span>UTC</span></div>
            <ul className="collab-activity">
              {g.items.map((e) => (
                <li key={e.id}><span>{describeEvent(e)}</span><time dateTime={e.createdAt}>{new Date(e.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></li>
              ))}
            </ul>
          </div>
        ))}
        {events.nextCursor && <div className="org-panel-body"><button className="org-btn" disabled={busy} onClick={older}>Older</button></div>}
      </section>
    </>
  );
}
