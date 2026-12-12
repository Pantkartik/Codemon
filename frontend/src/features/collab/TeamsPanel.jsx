import { useCallback, useEffect, useState } from "react";
import "./collab.css";
import { TEAM_ROLES, canManageRoster, canManageTeams, isOrgAdmin, teamRoleLabel } from "./permissions";
import { useAction } from "./useAction";
import { Button, EmptyState, SkeletonRows, Banner, toast, useConfirm } from "../../ui";

function TeamDetail({ api, org, orgMembers, self, teamId, onBack, onChanged }) {
  const [team, setTeam] = useState(null);
  const [roster, setRoster] = useState([]);
  const [pick, setPick] = useState({ userId: "", role: "member" });
  const { error, setError, run } = useAction();
  const { confirm, dialog } = useConfirm();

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
        <div className="org-panel-head"><Button variant="ghost" icon="arrow-left" onClick={onBack}>Back to teams</Button></div>
        {error ? <div className="collab-pad"><Banner tone="danger" action={<Button size="sm" onClick={load}>Retry</Button>}>{error}</Banner></div> : <SkeletonRows rows={3} label="Loading team" />}
      </section>
    );
  }

  const deleteTeam = async () => {
    const ok = await confirm({ title: `Delete ${team.name}?`, description: "The team is removed from every project it was assigned to. Its members stay in the organization.", confirmLabel: "Delete team" });
    if (ok) run(async () => { await api.deleteTeam(teamId); await onChanged(); toast.success(`${team.name} was deleted.`); onBack(); });
  };
  const removeFromTeam = async (m) => {
    const ok = await confirm({ title: `Remove ${m.username}?`, description: `${m.username} leaves ${team.name}.`, confirmLabel: "Remove" });
    if (ok) act(() => api.removeTeamMember(teamId, m.userId), { refreshList: true });
  };

  const admin = isOrgAdmin(org.role);
  const manage = canManageRoster(org.role, team.myRole);
  const onRoster = new Set(roster.map((m) => m.userId));
  const candidates = orgMembers.filter((m) => !onRoster.has(m.userId));

  return (
    <section className="org-panel">
      <div className="org-panel-head">
        <Button variant="ghost" icon="arrow-left" onClick={onBack}>Back to teams</Button>
        {canManageTeams(org.role) && (
          <Button variant="danger" icon="trash" onClick={deleteTeam}>Delete team</Button>
        )}
      </div>
      <div className="org-panel-body">
        <div className="org-title">{team.name}</div>
        {team.description && <p className="collab-desc">{team.description}</p>}
        {error && <div style={{ marginTop: 12 }}><Banner tone="danger">{error}</Banner></div>}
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
      {roster.length === 0 ? <EmptyState icon="users" title="No one is on this team yet">{manage ? "Add organization members from the list above." : "A team lead or admin can add people."}</EmptyState> : (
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
                    <button className="org-btn org-btn-quiet org-btn-danger" onClick={() => removeFromTeam(m)}>Remove</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {dialog}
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
        {error && <div className="collab-pad"><Banner tone="danger" action={<Button size="sm" onClick={() => load()}>Retry</Button>}>{error}</Banner></div>}
        {!loaded && !error ? <SkeletonRows rows={3} label="Loading teams" /> : loaded && items.length === 0 ? (
          <EmptyState icon="users" title="No teams yet">{canManageTeams(org.role) ? "Teams group people so you can assign them to projects together. Create the first one below." : "An admin can create teams for this organization."}</EmptyState>
        ) : loaded && (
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
        <form className="org-panel" onSubmit={(e) => { e.preventDefault(); run(async () => { const t = await api.createTeam(form); setForm({ name: "", description: "" }); await load(); toast.success(`${t.name} created.`); setOpenId(t.id); }); }}>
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
            <Button type="submit" variant="primary" loading={busy}>Create team</Button>
          </div>
        </form>
      )}
    </>
  );
}
