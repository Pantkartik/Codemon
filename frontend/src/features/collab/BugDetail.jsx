import { statusLabel } from "./bugOptions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import BugForm from "./BugForm";
import { describeEvent } from "./events";
import { useAction } from "./useAction";
import { authorHandle, authorStyle } from "./authorColor";

const TRANSITION_LABEL = { triaged: "Mark triaged", in_progress: "Start work", resolved: "Mark resolved", closed: "Close", reopened: "Reopen" };

function Block({ title, children }) {
  if (!children) return null;
  return <div className="collab-block"><div className="org-label">{title}</div><div className="collab-pre">{children}</div></div>;
}

/** Comment text with @names highlighted, but only names that are real people on this project. */
function Body({ text, names }) {
  const parts = text.split(/((?<![\w@])@[A-Za-z0-9_-]{3,24})/g);
  return parts.map((part, i) => (part.startsWith("@") && names.has(part.slice(1).toLowerCase())
    ? <mark key={i} className="collab-mention">{part}</mark> : <span key={i}>{part}</span>));
}

function CommentBox({ people, onSubmit, busy }) {
  const [body, setBody] = useState("");
  const [caret, setCaret] = useState(0);
  const ref = useRef(null);
  const match = /(?<![\w@])@([A-Za-z0-9_-]*)$/.exec(body.slice(0, caret));
  const suggestions = match ? people.filter((p) => p.username.toLowerCase().startsWith(match[1].toLowerCase())).slice(0, 6) : [];

  const pick = (name) => {
    const before = body.slice(0, caret).replace(/@[A-Za-z0-9_-]*$/, `@${name} `);
    const next = before + body.slice(caret);
    setBody(next);
    setCaret(before.length);
    requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(before.length, before.length); });
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(body).then((ok) => ok && setBody("")); }}>
      <textarea
        ref={ref} className="org-input collab-textarea" rows={3} maxLength={4000} required value={body}
        placeholder="Write a comment. Type @ to mention someone on this project."
        aria-label="Comment" onChange={(e) => { setBody(e.target.value); setCaret(e.target.selectionStart); }}
        onKeyUp={(e) => setCaret(e.target.selectionStart)} onClick={(e) => setCaret(e.target.selectionStart)}
      />
      {suggestions.length > 0 && (
        <ul className="collab-suggest" role="listbox" aria-label="People to mention">
          {suggestions.map((p) => <li key={p.userId}><button type="button" role="option" onClick={() => pick(p.username)}>@{p.username}</button></li>)}
        </ul>
      )}
      <button className="org-btn" disabled={busy} style={{ marginTop: 8 }}>Comment</button>
    </form>
  );
}

export default function BugDetail({ api, projectId, bugId, role, locked, onBack }) {
  const [bug, setBug] = useState(null);
  const [comments, setComments] = useState({ items: [], nextCursor: null });
  const [requests, setRequests] = useState([]);
  const [history, setHistory] = useState({ items: [], nextCursor: null });
  const [people, setPeople] = useState([]);
  const [milestones, setMilestones] = useState([]);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState("");
  const { error, setError, busy, run } = useAction();
  const names = useMemo(() => new Set(people.map((p) => p.username.toLowerCase())), [people]);

  const load = useCallback(async () => {
    try {
      const b = await api.bug(projectId, bugId);
      const [c, r, h] = await Promise.all([api.bugComments(projectId, bugId, { limit: 50 }), api.bugRequests(projectId, bugId), api.bugHistory(projectId, bugId, { limit: 10 })]);
      setBug(b);
      setComments(c);
      setRequests(r);
      setHistory(h);
    } catch (e) {
      setError(e.message);
    }
  }, [api, projectId, bugId, setError]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.mentionable(projectId).then(setPeople).catch(() => {}); }, [api, projectId]);
  useEffect(() => {
    if (role === "lead") api.milestones(projectId, { status: "open", limit: 100 }).then((p) => setMilestones(p.items)).catch(() => {});
  }, [api, projectId, role]);

  const act = (fn) => run(async () => { await fn(); await load(); });

  if (!bug) {
    return (
      <section className="org-panel">
        <div className="org-panel-head"><button className="org-btn org-btn-quiet" onClick={onBack}>Back to bugs</button></div>
        {error ? <p role="alert" className="org-error collab-pad">{error}</p> : <p className="org-empty">Loading</p>}
      </section>
    );
  }

  const perm = bug.permissions;
  const frozen = locked;
  const pending = requests.filter((r) => r.status === "pending");
  const loadMoreComments = () => run(async () => {
    const more = await api.bugComments(projectId, bugId, { limit: 50, cursor: comments.nextCursor });
    setComments((cur) => ({ items: [...cur.items, ...more.items], nextCursor: more.nextCursor }));
  });

  return (
    <>
      <section className="org-panel">
        <div className="org-panel-head">
          <button className="org-btn org-btn-quiet" onClick={onBack}>Back to bugs</button>
          {!frozen && perm.canEdit && !editing && <button className="org-btn" onClick={() => setEditing(true)}>Edit</button>}
        </div>
        <div className="org-panel-body">
          {editing ? (
            <BugForm
              initial={{ ...bug, codeRef: bug.codeRef, priority: bug.priority, milestoneId: bug.milestone?.id }}
              triage={perm.canTriage} milestones={milestones} submitLabel="Save changes" busy={busy}
              onCancel={() => setEditing(false)}
              onSubmit={(input) => act(async () => { await api.updateBug(projectId, bugId, input); setEditing(false); })}
            />
          ) : (
            <>
              <div className="org-title"><span className="collab-key">{bug.key}</span> {bug.title}</div>
              <div className="collab-chips">
                <span className="collab-chip" data-status={bug.status}>{statusLabel(bug.status)}</span>
                <span className="collab-chip" data-severity={bug.severity}>{bug.severity} severity</span>
                <span className="collab-chip">{bug.type}</span>
                <span className="collab-chip">{bug.priority} priority</span>
                {bug.milestone && <span className="collab-chip">Milestone: {bug.milestone.title}</span>}
              </div>
              <div className="org-sub" style={{ marginTop: 10 }}>
                Reported by {bug.reporter?.name ?? "a former member"} on {new Date(bug.createdAt).toLocaleDateString()}
              </div>
              <div className="collab-resolver">
                <span className="org-label">Resolver</span>
                {bug.resolver ? <span className="collab-chip collab-chip-strong">{bug.key} &middot; {bug.resolver.name}</span> : <span className="org-role">Not assigned</span>}
                {!frozen && perm.canAssign && bug.resolver && <button className="org-btn org-btn-quiet org-btn-danger" onClick={() => act(() => api.clearResolver(projectId, bugId))}>Unassign</button>}
              </div>
              <Block title="Steps to reproduce">{bug.steps}</Block>
              <div className="collab-grid2">
                <Block title="Expected">{bug.expected}</Block>
                <Block title="Actual">{bug.actual}</Block>
              </div>
              <Block title="Environment">{bug.environment}</Block>
              <Block title="File or code reference">{bug.codeRef && <code>{bug.codeRef}</code>}</Block>
            </>
          )}
          {error && <p role="alert" className="org-error" style={{ marginTop: 12 }}>{error}</p>}
        </div>
        {!frozen && !editing && (perm.transitions.length > 0 || perm.canRequestAssignment) && (
          <div className="org-panel-body org-row" style={{ borderTop: "1px solid var(--org-line)", flexWrap: "wrap" }}>
            {perm.transitions.map((to) => (
              <button key={to} className="org-btn" disabled={busy} onClick={() => act(() => api.setBugStatus(projectId, bugId, to))}>{TRANSITION_LABEL[to]}</button>
            ))}
            {perm.canRequestAssignment && !asking && <button className="org-btn" onClick={() => setAsking(true)}>Request to resolve</button>}
          </div>
        )}
        {asking && (
          <form className="org-panel-body org-row" onSubmit={(e) => { e.preventDefault(); act(async () => { await api.requestAssignment(projectId, bugId, message); setAsking(false); setMessage(""); }); }}>
            <input className="org-input" aria-label="Message to the project lead" placeholder="Why you are a good fit (optional)" maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} />
            <button className="org-btn org-btn-primary" disabled={busy}>Send request</button>
            <button type="button" className="org-btn" onClick={() => setAsking(false)}>Cancel</button>
          </form>
        )}
      </section>

      {(pending.length > 0 || requests.length > 0) && (
        <section className="org-panel">
          <div className="org-panel-head"><span className="org-panel-title">Assignment requests</span></div>
          <table className="org-table">
            <thead><tr><th>Person</th><th>Message</th><th>Status</th><th /></tr></thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>{r.requester?.name}</td>
                  <td className="org-role collab-clip">{r.message}</td>
                  <td className="org-role">{r.status}</td>
                  <td className="actions">
                    {!frozen && perm.canAssign && r.status === "pending" && (
                      <>
                        <button className="org-btn org-btn-quiet" onClick={() => act(() => api.decideAssignment(projectId, bugId, r.id, "approve"))}>Approve</button>
                        <button className="org-btn org-btn-quiet org-btn-danger" onClick={() => act(() => api.decideAssignment(projectId, bugId, r.id, "reject"))}>Decline</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="org-panel">
        <div className="org-panel-head"><span className="org-panel-title">Comments</span></div>
        <ul className="collab-comments">
          {comments.items.length === 0 && <li className="org-note" style={{ margin: 0 }}>No comments yet.</li>}
          {comments.items.map((c) => (
            <li key={c.id}>
              <div className="collab-author-line">
                <strong className="collab-author" style={authorStyle(c.author?.name)} title={`Written by ${c.author?.name ?? "a former member"}`}>{authorHandle(c.author?.name)}</strong>
                <span className="org-role"> wrote</span> <time className="org-role" dateTime={c.createdAt}>{new Date(c.createdAt).toLocaleString()}</time></div>
              <div className="collab-pre"><Body text={c.body} names={names} /></div>
            </li>
          ))}
        </ul>
        {comments.nextCursor && <div className="org-panel-body"><button className="org-btn" onClick={loadMoreComments}>Load more</button></div>}
        {!frozen && perm.canComment && (
          <div className="org-panel-body" style={{ borderTop: "1px solid var(--org-line)" }}>
            <CommentBox people={people} busy={busy} onSubmit={async (body) => run(async () => { await api.addBugComment(projectId, bugId, body); await load(); })} />
          </div>
        )}
      </section>

      <section className="org-panel">
        <div className="org-panel-head"><span className="org-panel-title">History</span></div>
        <ul className="collab-activity">
          {history.items.map((e) => <li key={e.id}><span>{describeEvent(e)}</span><time dateTime={e.createdAt}>{new Date(e.createdAt).toLocaleString()}</time></li>)}
        </ul>
        {history.nextCursor && (
          <div className="org-panel-body">
            <button className="org-btn" onClick={() => run(async () => {
              const more = await api.bugHistory(projectId, bugId, { limit: 10, before: history.nextCursor });
              setHistory((cur) => ({ items: [...cur.items, ...more.items], nextCursor: more.nextCursor }));
            })}>Older</button>
          </div>
        )}
      </section>
    </>
  );
}
