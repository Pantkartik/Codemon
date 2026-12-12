import { useCallback, useEffect, useMemo, useState } from "react";
import "../collab/collab.css";
import { createCollabApi } from "../collab/api";
import ProjectsPanel from "../collab/ProjectsPanel";
import TeamsPanel from "../collab/TeamsPanel";
import { canActOn, canDeleteOrg, canDemote, canManage, canPromote, roleLabel } from "./permissions";

const copy = (text) => navigator.clipboard?.writeText(text);

const TABS = [["overview", "Overview"], ["projects", "Projects"], ["teams", "Teams"]];

export default function OrgDetail({ api, getToken, org, self, onChanged, onOpenWorkspace, focus }) {
  const [tab, setTab] = useState(focus ? "projects" : "overview");
  const collabApi = useMemo(() => createCollabApi(getToken, org.id), [getToken, org.id]);
  const [detail, setDetail] = useState(org);
  const [members, setMembers] = useState([]);
  const [invites, setInvites] = useState([]);
  const [newInvite, setNewInvite] = useState(null);
  const [username, setUsername] = useState("");
  const [uses, setUses] = useState(1);
  const [hours, setHours] = useState(24);
  const [error, setError] = useState("");

  const manage = canManage(org.role);
  const percent = Math.min(100, Math.round((detail.memberCount / detail.memberLimit) * 100));

  const load = useCallback(async () => {
    try {
      const [d, m] = await Promise.all([api.get(org.id), api.members(org.id)]);
      setDetail(d);
      setMembers(m);
      if (manage) setInvites(await api.invites(org.id));
    } catch (e) {
      setError(e.message);
    }
  }, [api, org.id, manage]);

  useEffect(() => { load(); }, [load]);

  const act = async (fn, { refreshOrgs = false } = {}) => {
    setError("");
    try {
      await fn();
      await load();
      if (refreshOrgs) await onChanged();
    } catch (e) {
      setError(e.message);
    }
  };

  const removeMember = (m) => {
    if (window.confirm(`Remove ${m.username} from ${org.name}?`)) act(() => api.removeMember(org.id, m.userId), { refreshOrgs: true });
  };

  const deleteOrg = async () => {
    const typed = window.prompt(`This permanently deletes ${org.name} for every member. Type its name to confirm.`);
    if (typed !== org.name) return;
    act(() => api.remove(org.id), { refreshOrgs: true });
  };

  const leave = () => {
    if (window.confirm(`Leave ${org.name}?`)) act(() => api.leave(org.id), { refreshOrgs: true });
  };

  return (
    <>
      <section className="org-panel">
        <div className="org-panel-head">
          <div>
            <div className="org-title">{org.name}</div>
            <div className="org-sub">{roleLabel(org.role)} &middot; {detail.memberCount} of {detail.memberLimit} members</div>
          </div>
          <button className="org-btn org-btn-primary" onClick={onOpenWorkspace}>Open workspace</button>
        </div>
        <div className="org-panel-body">
          <div className="org-meter" aria-hidden="true"><span style={{ width: `${percent}%` }} /></div>
          {error && <p role="alert" className="org-error" style={{ marginTop: 12 }}>{error}</p>}
        </div>
      </section>

      <nav className="collab-nav" role="tablist" aria-label="Organization sections">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>

      {tab === "projects" && <ProjectsPanel api={collabApi} org={org} orgMembers={members} focus={focus} />}
      {tab === "teams" && <TeamsPanel api={collabApi} org={org} orgMembers={members} self={self} />}

      {tab === "overview" && (
        <>

      {manage && (
        <section className="org-panel">
          <div className="org-panel-head"><span className="org-panel-title">Access</span></div>
          <div className="org-panel-body">
            <div className="org-code-row">
              <div>
                <div className="org-label">Organization code</div>
                <div className="org-code">{detail.code}</div>
              </div>
              <div className="org-row">
                <button className="org-btn" onClick={() => copy(detail.code)}>Copy</button>
                <button className="org-btn" onClick={() => window.confirm("Rotating the code stops the old one from working. Continue?") && act(() => api.rotateCode(org.id))}>Rotate</button>
              </div>
            </div>
            <p className="org-note">Anyone with this code can join until the organization is full. Rotate it if it leaks. Prefer an invite link for individuals.</p>

            <hr style={{ border: 0, borderTop: "1px solid var(--org-line)", margin: "20px 0" }} />

            <form className="org-row" onSubmit={(e) => {
              e.preventDefault();
              act(async () => { setNewInvite(await api.createInvite(org.id, { maxUses: Number(uses), ttlHours: Number(hours) })); });
            }}>
              <label className="org-field" style={{ margin: 0 }}>
                <span className="org-label">Uses</span>
                <input className="org-input" type="number" min="1" max="50" value={uses} onChange={(e) => setUses(e.target.value)} style={{ width: 80 }} />
              </label>
              <label className="org-field" style={{ margin: 0 }}>
                <span className="org-label">Expires in (hours)</span>
                <input className="org-input" type="number" min="1" max="720" value={hours} onChange={(e) => setHours(e.target.value)} style={{ width: 120 }} />
              </label>
              <button className="org-btn" style={{ alignSelf: "flex-end" }}>Create invite link</button>
            </form>
            {newInvite && (
              <div>
                <div className="org-link">{newInvite.url}</div>
                <div className="org-row" style={{ marginTop: 8, alignItems: "center" }}>
                  <button className="org-btn" onClick={() => copy(newInvite.url)}>Copy link</button>
                  <span className="org-note" style={{ margin: 0 }}>Shown once. It cannot be retrieved later.</span>
                </div>
              </div>
            )}

            {invites.length > 0 && (
              <table className="org-table" style={{ marginTop: 20 }}>
                <thead><tr><th>Invite</th><th>Uses</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {invites.map((i) => (
                    <tr key={i.id}>
                      <td>{new Date(i.createdAt).toLocaleDateString()}</td>
                      <td>{i.uses}/{i.maxUses}</td>
                      <td className="org-role">{i.status}</td>
                      <td className="actions">
                        {i.status === "active" && <button className="org-btn org-btn-quiet" onClick={() => act(() => api.revokeInvite(org.id, i.id))}>Revoke</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      <section className="org-panel">
        <div className="org-panel-head"><span className="org-panel-title">Members</span></div>
        {manage && (
          <form className="org-panel-body org-row" onSubmit={(e) => {
            e.preventDefault();
            act(async () => { await api.addMember(org.id, username); setUsername(""); }, { refreshOrgs: true });
          }}>
            <input className="org-input" placeholder="Add by username" aria-label="Username to add" value={username} onChange={(e) => setUsername(e.target.value)} required />
            <button className="org-btn">Add</button>
          </form>
        )}
        <table className="org-table">
          <thead><tr><th>Name</th><th>Role</th><th /></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.userId}>
                <td>{m.username}{m.username === self && <span className="org-role"> (you)</span>}</td>
                <td className="org-role" data-role={m.role}>{roleLabel(m.role)}</td>
                <td className="actions">
                  {canPromote(org.role, m.role) && <button className="org-btn org-btn-quiet" onClick={() => act(() => api.setRole(org.id, m.userId, "admin"))}>Make admin</button>}
                  {canDemote(org.role, m.role) && <button className="org-btn org-btn-quiet" onClick={() => act(() => api.setRole(org.id, m.userId, "member"))}>Make member</button>}
                  {manage && m.username !== self && canActOn(org.role, m.role) && <button className="org-btn org-btn-quiet org-btn-danger" onClick={() => removeMember(m)}>Remove</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="org-panel">
        <div className="org-panel-body org-row" style={{ justifyContent: "flex-end" }}>
          {org.role !== "owner" && <button className="org-btn" onClick={leave}>Leave organization</button>}
          {canDeleteOrg(org.role) && <button className="org-btn org-btn-danger" onClick={deleteOrg}>Delete organization</button>}
        </div>
      </section>
        </>
      )}
    </>
  );
}
