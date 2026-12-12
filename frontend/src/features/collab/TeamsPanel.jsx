import { useCallback, useEffect, useState } from "react";
import "./collab.css";
import { TEAM_ROLES, canManageRoster, canManageTeams, isOrgAdmin, teamRoleLabel } from "./permissions";
import { useAction } from "./useAction";

function TeamDetail({ api, org, orgMembers, self, teamId, onBack, onChanged }) {
  const [team, setTeam] = useState(null);
  const [roster, setRoster] = useState([]);
  const [pick, setPick] = useState({ userId: "", role: "member" });
  const { error, setError, run } = useAction();

  const load = useCallback(async () => {
    try {
      const [t, r] = await Promise.all([api.team(teamId), api.teamMembers(teamId)]);
      setTeam(t);
      setRoster(r);
    } catch (e) {
      setError(e.message);
    }
  }, [api, teamId, setError]);
  useEffect(() => { load(); }, [load]);

  const act = (fn, { refreshList = false } = {}) => run(async () => { await fn(); await load(); if (refreshList) await onChanged(); });

  if (!team) {
    return (
      <section className="org-panel">
        <div className="org-panel-head"><button className="org-btn org-btn-quiet" onClick={onBack}>Back to teams</button></div>
        {error ? <p role="alert" className="org-error collab-pad">{error}</p> : <p className="org-empty">Loading</p>}
      </section>
    );
  }

  const admin = isOrgAdmin(org.role);
  const manage = canManageRoster(org.role, team.myRole);
  const onRoster = new Set(roster.map((m) => m.userId));
  const candidates = orgMembers.filter((m) => !onRoster.has(m.userId));

  return (
    <section className="org-panel">
      <div className="org-panel-head">
        <button className="org-btn org-btn-quiet" onClick={onBack}>Back to teams</button>
        {canManageTeams(org.role) && (
          <button className="org-btn org-btn-danger" onClick={() => window.confirm(`Delete team ${team.name}? It is removed from every project it was assigned to.`) && run(async () => { await api.deleteTeam(teamId); await onChanged(); onBack(); })}>Delete team</button>
        )}
      </div>
      <div className="org-panel-body">
        <div className="org-title">{team.name}</div>
        {team.description && <p className="collab-desc">{team.description}</p>}
        {error && <p role="alert" className="org-error" style={{ marginTop: 12 }}>{error}</p>}
      </div>
      {manage && (
        <form className="org-panel-body org-row" onSubmit={(e) => { e.preventDefault(); act(async () => { await api.addTeamMember(teamId, pick.userId, pick.role); setPick({ ...pick, userId: "" }); }, { refreshList: true }); }}>
          <select className="org-input" aria-label="Organization member" value={pick.userId} onChange={(e) => setPick({ ...pick, userId: e.target.value })} required>
            <option value="">Add a member of {org.name}</option>
            {candidates.map((m) => <option key={m.userId} value={m.userId}>{m.username}</option>)}
          </select>
          {admin && (
            <select className="org-input collab-narrow" aria-label="Role" value={pick.role} onChange={(e) => setPick({ ...pick, role: e.target.value })}>
              {TEAM_ROLES.map((r) => <option key={r} value={r}>{teamRoleLabel(r)}</option>)}
            </select>
          )}
          <button className="org-btn">Add</button>
        </form>
      )}
      {roster.length === 0 ? <p className="org-empty">No one is on this team yet.</p> : (
        <table className="org-table">
          <thead><tr><th>Name</th><th>Role</th><th /></tr></thead>
          <tbody>
            {roster.map((m) => (
              <tr key={m.userId}>
                <td>{m.username}</td>
                <td>
                  {admin ? (
                    <select className="org-input collab-inline" aria-label={`Role of ${m.username}`} value={m.role} onChange={(e) => act(() => api.setTeamMemberRole(teamId, m.userId, e.target.value))}>
                      {TEAM_ROLES.map((r) => <option key={r} value={r}>{teamRoleLabel(r)}</option>)}
                    </select>
                  ) : <span className="org-role">{teamRoleLabel(m.role)}</span>}
                </td>
                <td className="actions">
                  {(manage || m.username === self) && (
                    <button className="org-btn org-btn-quiet org-btn-danger" onClick={() => act(() => api.removeTeamMember(teamId, m.userId), { refreshList: true })}>Remove</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function TeamsPanel({ api, org, orgMembers, self }) {
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [form, setForm] = useState({ name: "", description: "" });
  const { error, setError, busy, run } = useAction();

  const load = useCallback(async (after) => {
    try {
      const page = await api.teams({ cursor: after, limit: 25 });
      setItems((current) => (after ? [...current, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setLoaded(true);
    } catch (e) {
      setError(e.message);
    }
  }, [api, setError]);
  useEffect(() => { load(); }, [load]);

  if (openId) {
    return <TeamDetail api={api} org={org} orgMembers={orgMembers} self={self} teamId={openId} onBack={() => setOpenId(null)} onChanged={() => load()} />;
  }

  return (
    <>
      <section className="org-panel">
        <div className="org-panel-head"><span className="org-panel-title">Teams</span></div>
        {error && <p role="alert" className="org-error collab-pad">{error}</p>}
        {!loaded ? <p className="org-empty">Loading</p> : items.length === 0 ? (
          <p className="org-empty">{canManageTeams(org.role) ? "No teams yet. Create one below." : "No teams yet."}</p>
        ) : (
          <table className="org-table">
            <thead><tr><th>Team</th><th>Members</th><th>Description</th></tr></thead>
            <tbody>
              {items.map((t) => (
                <tr key={t.id} className="collab-row" onClick={() => setOpenId(t.id)}>
                  <td><button className="collab-link" onClick={(e) => { e.stopPropagation(); setOpenId(t.id); }}>{t.name}</button></td>
                  <td className="org-role">{t.memberCount}</td>
                  <td className="org-role collab-clip">{t.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cursor && <div className="org-panel-body"><button className="org-btn" onClick={() => load(cursor)}>Load more</button></div>}
      </section>

      {canManageTeams(org.role) && (
        <form className="org-panel" onSubmit={(e) => { e.preventDefault(); run(async () => { const t = await api.createTeam(form); setForm({ name: "", description: "" }); await load(); setOpenId(t.id); }); }}>
          <div className="org-panel-head"><span className="org-panel-title">New team</span></div>
          <div className="org-panel-body">
            <label className="org-field">
              <span className="org-label">Name</span>
              <input className="org-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} maxLength={48} />
            </label>
            <label className="org-field">
              <span className="org-label">Description (optional)</span>
              <input className="org-input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={500} />
            </label>
            <button className="org-btn org-btn-primary" disabled={busy}>Create team</button>
          </div>
        </form>
      )}
    </>
  );
}
