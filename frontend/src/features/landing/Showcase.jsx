import { useState } from "react";
import { colorFor } from "../presence/colors";
import Icon from "../../ui/Icon";
import { stickyProgress, tabForProgress, windowScale } from "./motion";
import { useScrollVar } from "./hooks";

const TABS = [
  { id: "editor", label: "Editor", icon: "file" },
  { id: "projects", label: "Projects", icon: "folder" },
  { id: "bugs", label: "Bugs", icon: "alert" },
  { id: "timeline", label: "Timeline", icon: "history" },
];

function EditorPanel() {
  return (
    <div className="lp-w-editor">
      <ul className="lp-w-tree" aria-label="Sample file tree">
        <li><Icon name="folder-open" size={14} /> src</li>
        <li className="i"><Icon name="folder" size={14} /> auth</li>
        <li className="i on"><Icon name="file" size={14} /> session.js</li>
        <li className="i"><Icon name="file" size={14} /> tokens.js</li>
        <li><Icon name="file" size={14} /> README.md</li>
      </ul>
      <pre className="lp-code lp-code-lg"><code>
        <span className="l"><b className="k">import</b> {"{"} rotate {"}"} <b className="k">from</b> <b className="s">"./tokens.js"</b>;</span>
        <span className="l" />
        <span className="l"><b className="k">export async function</b> <b className="f">refresh</b>(session) {"{"}</span>
        <span className="l">  <b className="k">const</b> token = <b className="k">await</b> <b className="f">rotate</b>(session.id);</span>
        <span className="l">  <b className="k">if</b> (!token) <b className="k">return</b> <b className="f">signOut</b>(session);</span>
        <span className="l typing">  <b className="k">return</b> {"{"} ...session, token {"}"};</span>
        <span className="l">{"}"}</span>
      </code>
        <span className="lp-caret c1" style={{ "--c": colorFor("asha"), "--col": 41, "--row": 3 }}><em>Asha</em></span>
        <span className="lp-caret c2 follow" style={{ "--c": colorFor("rohan"), "--col": 31, "--row": 5 }}><em>Rohan</em></span>
      </pre>
    </div>
  );
}

function ProjectsPanel() {
  const rows = [["Atlas", "Beta release", 72, "Lead"], ["Orbit", "API contract", 40, "Contributor"], ["Lumen", "Usability tests", 90, "Tester"]];
  return (
    <div className="lp-w-stack">
      <dl className="lp-w-stats">
        {[["3", "Projects"], ["12", "Teammates"], ["68%", "Avg. progress"]].map(([v, l]) => (<div key={l}><dd>{v}</dd><dt>{l}</dt></div>))}
      </dl>
    <ul className="lp-w-list">
      {rows.map(([n, m, p, role]) => (
        <li key={n}>
          <div><strong>{n}</strong><span>{m} · {role}</span></div>
          <div className="lp-bar" role="img" aria-label={`${p}% of tasks done`}><i style={{ transform: `scaleX(${p / 100})` }} /></div>
          <b>{p}%</b>
        </li>
      ))}
    </ul>
    </div>
  );
}

function BugsPanel() {
  const rows = [["Login fails after token expiry", "In review", "warn"], ["Caret label overlaps code", "Open", "danger"], ["Invite link copy toast", "Closed", "ok"]];
  return (
    <ul className="lp-w-list">
      {rows.map(([t, s, tone]) => (
        <li key={t}><div><strong>{t}</strong><span>Filed by a tester · 2 comments</span></div><span className={`lp-pill ${tone}`}>{s}</span></li>
      ))}
    </ul>
  );
}

function TimelinePanel() {
  const rows = [["Rohan closed a bug", "10:14", "rohan"], ["Asha requested review", "10:09", "asha"], ["Meera moved milestone “Beta”", "09:58", "meera"], ["Team Frontend assigned to Atlas", "09:40", "dev"]];
  return (
    <ol className="lp-tl lp-tl-lg">
      {rows.map(([t, time, who]) => (<li key={t}><i style={{ background: colorFor(who) }} /><span>{t}</span><time>{time}</time></li>))}
    </ol>
  );
}

const PANELS = { editor: EditorPanel, projects: ProjectsPanel, bugs: BugsPanel, timeline: TimelinePanel };

/** Sticky scene: the window grows into place as you scroll, then each tab takes its turn. Loaded lazily. */
export default function Showcase() {
  const [tab, setTab] = useState(0);
  const ref = useScrollVar((r, vh) => stickyProgress(r.top, r.height, vh), {
    name: "--p",
    rest: 1,
    onValue: (p) => { if (window.matchMedia("(min-width: 800px)").matches) setTab(tabForProgress(p, TABS.length)); },
  });
  const Panel = PANELS[TABS[tab].id];
  return (
    <div className="lp-showcase" ref={ref} style={{ "--scale-from": windowScale(0) }}>
      <div className="lp-showcase-sticky">
        <div className="lp-window">
          <div className="lp-window-bar">
            <span className="dots" aria-hidden="true"><i /><i /><i /></span>
            <div className="lp-tabs" role="tablist" aria-label="Workspace areas">
              {TABS.map((t, i) => (
                <button key={t.id} type="button" role="tab" aria-selected={i === tab} onClick={() => setTab(i)}><Icon name={t.icon} size={14} />{t.label}</button>
              ))}
            </div>
            <span className="lp-chip live"><i /> 3 online</span>
          </div>
          <div className="lp-window-body" role="tabpanel" key={TABS[tab].id}><Panel /></div>
          <div className="lp-window-foot" aria-hidden="true"><span><i /> Synced</span><span>Sample data</span><span className="lp-foot-av">{["asha", "rohan", "meera"].map((w) => <i key={w} style={{ background: colorFor(w) }} />)}</span></div>
        </div>
      </div>
    </div>
  );
}
