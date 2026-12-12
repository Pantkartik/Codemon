import { useCallback, useEffect, useState } from "react";
import { PROJECT_ROLES, TEAM_ASSIGNMENT_ROLES, canManageProject, projectRoleLabel } from "./permissions";
import { describeEvent } from "./events";
import { useAction } from "./useAction";
import MilestonesSection from "./MilestonesSection";
import { Button, SkeletonRows, Banner, useConfirm } from "../../ui";
import BugsPanel from "./BugsPanel";
import TimelinePanel from "./TimelinePanel";

export default function ProjectDetail({ api, org, orgMembers, projectId, initialBugId, onBack }) {
  const [tab, setTab] = useState(initialBugId ? "bugs" : "overview");
  const [project, setProject] = useState(null);
  const [members, setMembers] = useState([]);
  const [assigned, setAssigned] = useState([]);
  const [allTeams, setAllTeams] = useState([]);
  const [events, setEvents] = useState({ items: [], nextCursor: null });
  const [edit, setEdit] = useState(null);
  const [memberPick, setMemberPick] = useState({ userId: "", role: "contributor" });
  const [teamPick, setTeamPick] = useState({ teamId: "", role: "contributor" });
  const { error, setError, run } = useAction();
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    try {
      const p = await api.project(projectId);
      const [m, t, ev] = await Promise.all([api.projectMembers(projectId), api.projectTeams(projectId), api.projectEvents(projectId, { limit: 10 })]);
      setProject(p);
      setMembers(m);
      setAssigned(t);
      setEvents(ev);
      if (canManageProject(p.myRole)) setAllTeams((await api.teams({ limit: 100 })).items);
    } catch (e) {
      setError(e.message);
    }
  }, [api, projectId, setError]);

  useEffect(() => { load(); }, [load]);

  const act = (fn) => run(async () => { await fn(); await load(); });

  const olderEvents = () => run(async () => {
    const more = await api.projectEvents(projectId, { limit: 10, before: events.nextCursor });
    setEvents((cur) => ({ items: [...cur.items, ...more.items], nextCursor: more.nextCursor }));
  });

  if (!project) {
    return (
      <section className="org-panel">
        <div className="org-panel-head"><Button variant="ghost" icon="arrow-left" onClick={onBack}>Back to projects</Button></div>
        {error ? <div className="collab-pad"><Banner tone="danger" action={<Button size="sm" onClick={load}>Retry</Button>}>{error}</Banner></div> : <SkeletonRows rows={4} label="Loading project" />}
      </section>
    );
  }

  const lead = canManageProject(project.myRole);
  const archived = project.status === "archived";
  const editable = lead && !archived;
  const memberIds = new Set(members.map((m) => m.userId));
  const assignedIds = new Set(assigned.map((t) => t.teamId));
  const candidates = orgMembers.filter((m) => !memberIds.has(m.userId));
  const teamCandidates = allTeams.filter((t) => !assignedIds.has(t.id));

  return (
    <>
      <section className="org-panel">
        <div className="org-panel-head">
          <Button variant="ghost" icon="arrow-left" onClick={onBack}>Back to projects</Button>
          {lead && (
            <div className="org-row">
              {editable && !edit && <button className="org-btn" onClick={() => setEdit({ name: project.name, description: project.description })}>Edit</button>}
              {archived
                ? <button className="org-btn" onClick={() => act(() => api.unarchiveProject(projectId))}>Restore</button>
                : <button className="org-btn" onClick={async () => (await confirm({ title: "Archive this project?", description: "It becomes read-only for everyone until you restore it.", confirmLabel: "Archive project", tone: "primary" })) && act(() => api.archiveProject(projectId))}>Archive</button>}
            </div>
          )}
        </div>
        <div className="org-panel-body">
          {edit ? (
            <form onSubmit={(e) => { e.preventDefault(); act(async () => { await api.updateProject(projectId, edit); setEdit(null); }); }}>
              <label className="org-field">
                <span className="org-label">Name</span>
                <input className="org-input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required minLength={3} maxLength={64} />
              </label>
              <label className="org-field">
                <span className="org-label">Description</span>
                <textarea className="org-input collab-textarea" rows={4} maxLength={2000} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
              </label>
              <div className="org-row"><button className="org-btn org-btn-primary">Save</button><button type="button" className="org-btn" onClick={() => setEdit(null)}>Cancel</button></div>
            </form>
          ) : (
            <>
              <div className="org-title"><span className="collab-key">{project.key}</span> {project.name}</div>
              <div className="org-sub">
                {archived ? "Archived, read-only" : "Active"} &middot; your role: {projectRoleLabel(project.myRole)}
              </div>
              {project.description && <p className="collab-desc">{project.description}</p>}
            </>
          )}
          {error && <p role="alert" className="org-error" style={{ marginTop: 12 }}>{error}</p>}
        </div>
      </section>

      <nav className="collab-nav" role="tablist" aria-label="Project sections">
        {[["overview", "Overview"], ["bugs", "Bugs"], ["timeline", "Timeline"]].map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>

      {tab === "bugs" && <BugsPanel api={api} project={project} initialBugId={initialBugId} />}
      {tab === "timeline" && <TimelinePanel api={api} projectId={projectId} orgMembers={orgMembers} />}
      {tab === "overview" && <>
      <MilestonesSection api={api} projectId={projectId} role={project.myRole} locked={archived} onChanged={load} />

      <section className="org-panel">
        <div className="org-panel-head"><span className="org-panel-title">People</span></div>
        {editable && (
          <form className="org-panel-body org-row" onSubmit={(e) => { e.preventDefault(); act(async () => { await api.addProjectMember(projectId, memberPick.userId, memberPick.role); setMemberPick({ ...memberPick, userId: "" }); }); }}>
            <select className="org-input" aria-label="Organization member" value={memberPick.userId} onChange={(e) => setMemberPick({ ...memberPick, userId: e.target.value })} required>
              <option value="">Add a member of {org.name}</option>
              {candidates.map((m) => <option key={m.userId} value={m.userId}>{m.username}</option>)}
            </select>
            <select className="org-input collab-narrow" aria-label="Role" value={memberPick.role} onChange={(e) => setMemberPick({ ...memberPick, role: e.target.value })}>
              {PROJECT_ROLES.map((r) => <option key={r} value={r}>{projectRoleLabel(r)}</option>)}
            </select>
            <button className="org-btn">Add</button>
          </form>
        )}
        <table className="org-table">
          <thead><tr><th>Name</th><th>Role</th><th /></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.userId}>
                <td>{m.username}</td>
                <td>
                  {editable ? (
                    <select className="org-input collab-inline" aria-label={`Role of ${m.username}`} value={m.role} onChange={(e) => act(() => api.setProjectMemberRole(projectId, m.userId, e.target.value))}>
                      {PROJECT_ROLES.map((r) => <option key={r} value={r}>{projectRoleLabel(r)}</option>)}
                    </select>
                  ) : <span className="org-role">{projectRoleLabel(m.role)}</span>}
                </td>
                <td className="actions">
                  {editable && <button className="org-btn org-btn-quiet org-btn-danger" onClick={async () => (await confirm({ title: `Remove ${m.username}?`, description: "They lose access to this project.", confirmLabel: "Remove" })) && act(() => api.removeProjectMember(projectId, m.userId))}>Remove</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="org-note collab-pad">Organization owners and admins can open every project and are not listed here unless added.</p>
      </section>

      <section className="org-panel">
        <div className="org-panel-head"><span className="org-panel-title">Teams</span></div>
        {editable && (
          <form className="org-panel-body org-row" onSubmit={(e) => { e.preventDefault(); act(async () => { await api.assignTeam(projectId, teamPick.teamId, teamPick.role); setTeamPick({ ...teamPick, teamId: "" }); }); }}>
            <select className="org-input" aria-label="Team" value={teamPick.teamId} onChange={(e) => setTeamPick({ ...teamPick, teamId: e.target.value })} required>
              <option value="">{teamCandidates.length ? "Assign a team" : "No unassigned teams"}</option>
              {teamCandidates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <select className="org-input collab-narrow" aria-label="Team role" value={teamPick.role} onChange={(e) => setTeamPick({ ...teamPick, role: e.target.value })}>
              {TEAM_ASSIGNMENT_ROLES.map((r) => <option key={r} value={r}>{projectRoleLabel(r)}</option>)}
            </select>
            <button className="org-btn">Assign</button>
          </form>
        )}
        {assigned.length === 0 ? <p className="org-empty">No teams assigned.</p> : (
          <table className="org-table">
            <thead><tr><th>Team</th><th>Members</th><th>Role</th><th /></tr></thead>
            <tbody>
              {assigned.map((t) => (
                <tr key={t.teamId}>
                  <td>{t.name}</td>
                  <td className="org-role">{t.memberCount}</td>
                  <td>
                    {editable ? (
                      <select className="org-input collab-inline" aria-label={`Role of team ${t.name}`} value={t.role} onChange={(e) => act(() => api.setTeamAssignmentRole(projectId, t.teamId, e.target.value))}>
                        {TEAM_ASSIGNMENT_ROLES.map((r) => <option key={r} value={r}>{projectRoleLabel(r)}</option>)}
                      </select>
                    ) : <span className="org-role">{projectRoleLabel(t.role)}</span>}
                  </td>
                  <td className="actions">
                    {editable && <button className="org-btn org-btn-quiet org-btn-danger" onClick={() => act(() => api.unassignTeam(projectId, t.teamId))}>Unassign</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="org-note collab-pad">A team grants contributor or viewer access to everyone on it. Leads are always named people.</p>
      </section>

      <section className="org-panel">
        <div className="org-panel-head"><span className="org-panel-title">Recent activity</span></div>
        <ul className="collab-activity">
          {events.items.map((e) => (
            <li key={e.id}><span>{describeEvent(e)}</span><time dateTime={e.createdAt}>{new Date(e.createdAt).toLocaleString()}</time></li>
          ))}
        </ul>
        {events.nextCursor && <div className="org-panel-body"><button className="org-btn" onClick={olderEvents}>Older</button></div>}
      </section>
      </>}
      {dialog}
    </>
  );
}
