import { useCallback, useEffect, useMemo, useState } from "react";
import "../collab/collab.css";
import { createCollabApi } from "../collab/api";
import ProjectsPanel from "../collab/ProjectsPanel";
import TeamsPanel from "../collab/TeamsPanel";
import { Button, Icon, SkeletonRows, EmptyState, Banner, toast, useConfirm } from "../../ui";
import { canActOn, canDeleteOrg, canDemote, canManage, canPromote, roleLabel } from "./permissions";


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
  const [loaded, setLoaded] = useState(false);
  const [copied, setCopied] = useState("");
  const { confirm, dialog } = useConfirm();

  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(""), 1600);
      toast.success(`${what === "code" ? "Organization code" : "Invite link"} copied.`);
    } catch {
      toast.error("Could not copy. Select the text and copy it manually.");
    }
  };

  const manage = canManage(org.role);
  const percent = Math.min(100, Math.round((detail.memberCount / detail.memberLimit) * 100));

  const load = useCallback(async () => {
    try {
      const [d, m] = await Promise.all([api.get(org.id), api.members(org.id)]);
      setDetail(d);
      setMembers(m);
      if (manage) setInvites(await api.invites(org.id));
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoaded(true);
    }
  }, [api, org.id, manage]);

  useEffect(() => { load(); }, [load]);

  // Runs an action, refreshes, and tells the user how it went. `done` is the success toast.
  const act = async (fn, { refreshOrgs = false, done } = {}) => {
    setError("");
    try {
      await fn();
      await load();
      if (refreshOrgs) await onChanged();
      if (done) toast.success(done);
    } catch (e) {
      setError(e.message);
      toast.error(e.message);
    }
  };

  const removeMember = async (m) => {
    const ok = await confirm({ title: `Remove ${m.username}?`, description: `${m.username} loses access to ${org.name}, its projects and its teams. They can rejoin with a code or invite.`, confirmLabel: "Remove member" });
    if (ok) act(() => api.removeMember(org.id, m.userId), { refreshOrgs: true, done: `${m.username} was removed.` });
  };

  const deleteOrg = async () => {
    const ok = await confirm({ title: `Delete ${org.name}?`, description: "This permanently deletes the organization, its projects and teams for every member. It cannot be undone.", confirmLabel: "Delete organization", confirmText: org.name });
    if (ok) act(() => api.remove(org.id), { refreshOrgs: true, done: `${org.name} was deleted.` });
  };

  const leave = async () => {
    const ok = await confirm({ title: `Leave ${org.name}?`, description: "You will lose access until someone invites you again.", confirmLabel: "Leave organization" });
    if (ok) act(() => api.leave(org.id), { refreshOrgs: true, done: `You left ${org.name}.` });
  };

  const rotate = async () => {
    const ok = await confirm({ title: "Rotate the organization code?", description: "The current code stops working immediately. Anyone you shared it with will need the new one.", confirmLabel: "Rotate code", tone: "primary" });
    if (ok) act(() => api.rotateCode(org.id), { done: "A new code is active." });
  };

  return (
    <>
      <section className="org-panel">
        <div className="org-panel-head">
          <div>
            <div className="org-title">{org.name}</div>
            <div className="org-sub">{roleLabel(org.role)} &middot; {detail.memberCount} of {detail.memberLimit} members</div>
          </div>
          <Button variant="primary" onClick={onOpenWorkspace}>Open workspace<Icon name="chevron-right" /></Button>
        </div>
        <div className="org-panel-body">
          <div className="org-meter" aria-hidden="true"><span style={{ width: `${percent}%` }} /></div>
          {error && <Banner tone="danger" className="ui-enter" action={<Button size="sm" onClick={load}>Retry</Button>}>{error}</Banner>}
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
                <Button state={copied === "code" ? "success" : undefined} icon={copied === "code" ? "check" : "copy"} onClick={() => copy(detail.code, "code")}>{copied === "code" ? "Copied" : "Copy"}</Button>
                <Button icon="refresh" onClick={rotate}>Rotate</Button>
              </div>
            </div>
            <p className="org-note">Anyone with this code can join until the organization is full. Rotate it if it leaks. Prefer an invite link for individuals.</p>

            <hr style={{ border: 0, borderTop: "1px solid var(--org-line)", margin: "20px 0" }} />

            <form className="org-row" onSubmit={(e) => {
              e.preventDefault();
              act(async () => { setNewInvite(await api.createInvite(org.id, { maxUses: Number(uses), ttlHours: Number(hours) })); }, { done: "Invite link created." });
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
                  <Button state={copied === "link" ? "success" : undefined} icon={copied === "link" ? "check" : "copy"} onClick={() => copy(newInvite.url, "link")}>{copied === "link" ? "Copied" : "Copy link"}</Button>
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
                        {i.status === "active" && <button className="org-btn org-btn-quiet" onClick={() => act(() => api.revokeInvite(org.id, i.id), { done: "Invite revoked." })}>Revoke</button>}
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
            act(async () => { await api.addMember(org.id, username); setUsername(""); }, { refreshOrgs: true, done: `${username} was added.` });
          }}>
            <input className="org-input" placeholder="Add by username" aria-label="Username to add" value={username} onChange={(e) => setUsername(e.target.value)} required />
            <button className="org-btn">Add</button>
          </form>
        )}
        {!loaded ? <SkeletonRows rows={3} label="Loading members" /> : members.length === 0 ? <EmptyState icon="users" title="No members to show">Something went wrong loading this list. Try again.</EmptyState> : (
        <table className="org-table">
          <thead><tr><th>Name</th><th>Role</th><th /></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.userId}>
                <td>{m.username}{m.username === self && <span className="org-role"> (you)</span>}</td>
                <td className="org-role" data-role={m.role}>{roleLabel(m.role)}</td>
                <td className="actions">
                  {canPromote(org.role, m.role) && <button className="org-btn org-btn-quiet" onClick={() => act(() => api.setRole(org.id, m.userId, "admin"), { done: `${m.username} is now an admin.` })}>Make admin</button>}
                  {canDemote(org.role, m.role) && <button className="org-btn org-btn-quiet" onClick={() => act(() => api.setRole(org.id, m.userId, "member"), { done: `${m.username} is now a member.` })}>Make member</button>}
                  {manage && m.username !== self && canActOn(org.role, m.role) && <button className="org-btn org-btn-quiet org-btn-danger" onClick={() => removeMember(m)}>Remove</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </section>

      <section className="org-panel">
        <div className="org-panel-body org-row" style={{ justifyContent: "flex-end" }}>
          {org.role !== "owner" && <Button icon="logout" onClick={leave}>Leave organization</Button>}
          {canDeleteOrg(org.role) && <Button variant="danger" icon="trash" onClick={deleteOrg}>Delete organization</Button>}
        </div>
      </section>
        </>
      )}
      {dialog}
    </>
  );
}
