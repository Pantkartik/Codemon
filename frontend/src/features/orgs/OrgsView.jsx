import { useCallback, useEffect, useMemo, useState } from "react";
import "./orgs.css";
import { createOrgApi } from "./api";
import OrgDetail from "./OrgDetail";
import { Banner, Button, EmptyState, Field, Icon, SkeletonRows, ThemeToggle, toast } from "../../ui";
import NotificationsBell from "../collab/NotificationsBell";

/**
 * Organizations home: list, create, join by code, and consume invite links.
 * `onOpenWorkspace(org)` hands control back to the editor shell.
 */
export default function OrgsView({ getToken, username, inviteToken, onInviteConsumed, onOpenWorkspace, onBack }) {
  const api = useMemo(() => createOrgApi(getToken), [getToken]);
  const [orgs, setOrgs] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [focus, setFocus] = useState(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const list = await api.list();
      setOrgs(list);
      setSelectedId((current) => (list.some((o) => o.id === current) ? current : list[0]?.id ?? null));
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoaded(true);
    }
  }, [api]);

  useEffect(() => { refresh(); }, [refresh]);

  // Invite links are consumed once, then removed from the address bar and history.
  useEffect(() => {
    if (!inviteToken) return;
    (async () => {
      try {
        const org = await api.joinWithInvite(inviteToken);
        await refresh();
        setSelectedId(org.id);
        toast.success(`You joined ${org.name}.`);
      } catch (e) {
        setError(e.message);
      } finally {
        onInviteConsumed?.();
      }
    })();
  }, [inviteToken, api, refresh, onInviteConsumed]);

  const run = async (action) => {
    setBusy(true);
    setError("");
    try { await action(); } catch (e) { setError(e.message); toast.error(e.message); } finally { setBusy(false); }
  };

  const create = (e) => {
    e.preventDefault();
    run(async () => {
      const org = await api.create(name);
      setName("");
      await refresh();
      setSelectedId(org.id);
      toast.success(`${org.name} created. You are the owner.`);
    });
  };

  const join = (e) => {
    e.preventDefault();
    run(async () => {
      const org = await api.joinWithCode(code);
      setCode("");
      await refresh();
      setSelectedId(org.id);
      toast.success(`You joined ${org.name}.`);
    });
  };

  const selected = orgs.find((o) => o.id === selectedId);

  return (
    <main className="org">
      <div className="org-shell">
        <header className="org-top">
          <div>
            <h1 className="org-title">Organizations</h1>
            <p className="org-sub">Signed in as {username}</p>
          </div>
          <div className="org-row" style={{ alignItems: "center" }}>
            <NotificationsBell getToken={getToken} onOpen={(n) => { setFocus({ projectId: n.projectId, bugId: n.bugId, at: Date.now() }); setSelectedId(n.orgId); }} />
            <ThemeToggle />
            <Button icon="arrow-left" onClick={onBack}>Back to lobby</Button>
          </div>
        </header>

        {error && <Banner tone="danger" className="ui-mb" action={<Button size="sm" onClick={refresh}>Retry</Button>}>{error}</Banner>}

        <div className="org-grid">
          <aside>
            <section className="org-panel">
              <div className="org-panel-head"><span className="org-panel-title">Yours</span></div>
              {!loaded ? (
                <SkeletonRows rows={2} label="Loading organizations" />
              ) : orgs.length === 0 ? (
                <EmptyState icon="building" title="No organizations yet">Create one below, or join with a code or invite link.</EmptyState>
              ) : (
                <ul className="org-list ui-stagger">
                  {orgs.map((o, i) => (
                    <li key={o.id} style={{ "--i": i }}>
                      <button className="org-item" aria-current={o.id === selectedId} onClick={() => setSelectedId(o.id)}>
                        <span className="org-item-name">{o.name}</span>
                        <span className="org-item-meta">{o.memberCount}/{o.memberLimit}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <form className="org-panel" onSubmit={create}>
              <div className="org-panel-head"><span className="org-panel-title">Create</span></div>
              <div className="org-panel-body">
                <div className="org-field">
                  <label className="org-label" htmlFor="org-name">Organization name</label>
                  <input id="org-name" className="org-input" value={name} onChange={(e) => setName(e.target.value)} required minLength={3} maxLength={48} placeholder="e.g. Graphic Era Labs" />
                </div>
                <Button type="submit" variant="primary" loading={busy}>Create organization</Button>
                <p className="org-note">You become the owner and can promote admins.</p>
              </div>
            </form>

            <form className="org-panel" onSubmit={join}>
              <div className="org-panel-head"><span className="org-panel-title">Join with a code</span></div>
              <div className="org-panel-body">
                <div className="org-field">
                  <label className="org-label" htmlFor="org-code">Organization code</label>
                  <input id="org-code" className="org-input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXXX-XXXXX" autoComplete="off" required />
                </div>
                <Button type="submit" loading={busy}>Join</Button>
                <p className="org-note">Have an invite link instead? Open it while signed in.</p>
              </div>
            </form>
          </aside>

          <section>
            {selected ? (
              <OrgDetail
                key={`${selected.id}:${focus?.at ?? 0}`}
                focus={focus?.projectId && orgs.some((o) => o.id === selectedId) ? focus : null}
                api={api}
                getToken={getToken}
                org={selected}
                self={username}
                onChanged={refresh}
                onOpenWorkspace={() => onOpenWorkspace(selected)}
              />
            ) : (
              <div className="org-panel">{loaded ? <EmptyState icon="building" title="Pick or create an organization">Organizations hold your projects, teams and shared workspaces.</EmptyState> : <SkeletonRows rows={4} label="Loading" />}</div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
