import { useEffect, useState } from "react";
import { colorFor } from "../presence/colors";
import { usePrefersReducedMotion } from "./hooks";
import Icon from "../../ui/Icon";

const CARDS = ["editor", "bug", "timeline"];

function Editor() {
  const asha = colorFor("asha");
  const rohan = colorFor("rohan");
  return (
    <div className="lp-card-body">
      <div className="lp-card-top">
        <span className="lp-chip"><Icon name="file" size={12} /> auth/session.js</span>
        <span className="lp-avatars" aria-label="Two people editing">
          <i style={{ background: asha }}>A</i><i style={{ background: rohan }}>R</i>
        </span>
      </div>
      <pre className="lp-code" aria-label="Shared code editor, sample">
        <code>
          <span className="l"><b className="k">export async function</b> <b className="f">refresh</b>(session) {"{"}</span>
          <span className="l">  <b className="k">const</b> token = <b className="k">await</b> <b className="f">rotate</b>(session.id);</span>
          <span className="l">  <b className="k">if</b> (!token) <b className="k">return</b> <b className="f">signOut</b>(session);</span>
          <span className="l typing">  <b className="k">return</b> {"{"} ...session, token {"}"};</span>
          <span className="l"><b className="c">  // merged by Yjs, no conflicts</b></span>
          <span className="l">{"}"}</span>
        </code>
        <span className="lp-caret c1" style={{ "--c": asha, "--col": 1, "--row": 5 }}><em>Asha</em></span>
        <span className="lp-caret c2 follow" style={{ "--c": rohan, "--col": 31, "--row": 3 }}><em>Rohan</em></span>
      </pre>
      <div className="lp-row"><i className="lp-live" /> Asha and Rohan are editing · synced</div>
    </div>
  );
}

function Bug() {
  return (
    <div className="lp-card-body">
      <div className="lp-card-top">
        <span className="lp-chip"><Icon name="alert" size={12} /> Bug tracker</span>
        <span className="lp-pill warn">In review</span>
      </div>
      <h3 className="lp-card-title">Login fails after token expiry</h3>
      <p className="lp-card-sub">Filed by a tester · Project Atlas</p>
      <div className="lp-steps" aria-label="Status workflow">
        <span data-done>Open</span><span data-done>In progress</span><span data-now>In review</span><span>Closed</span>
      </div>
      <div className="lp-row"><span className="lp-avatars"><i style={{ background: colorFor("rohan") }}>R</i></span><span>Resolver requested. A lead approves the close.</span></div>
      <div className="lp-bubble"><span style={{ "--c": colorFor("asha") }}>@asha</span> can you check the refresh path before we close this?</div>
    </div>
  );
}

function Timeline() {
  const rows = [
    ["Asha joined Project Atlas", "10:02", "asha"],
    ["Rohan closed a bug", "10:14", "rohan"],
    ["Milestone “Beta” moved to Friday", "10:31", "meera"],
    ["Team Frontend assigned to Atlas", "10:40", "dev"],
  ];
  return (
    <div className="lp-card-body">
      <div className="lp-card-top"><span className="lp-chip"><Icon name="history" size={12} /> Project timeline</span><span className="lp-pill">Today</span></div>
      <ol className="lp-tl">
        {rows.map(([t, time, who]) => (
          <li key={t}><i style={{ background: colorFor(who) }} /><span>{t}</span><time>{time}</time></li>
        ))}
      </ol>
    </div>
  );
}

const BODY = { editor: Editor, bug: Bug, timeline: Timeline };

/** Three product cards stacked like the hero reference: the front one is live, the others fan out behind it. */
export default function HeroCards() {
  const reduced = usePrefersReducedMotion();
  const [front, setFront] = useState(0);
  useEffect(() => {
    if (reduced) return undefined;
    const id = setInterval(() => { if (!document.hidden) setFront((f) => (f + 1) % CARDS.length); }, 5200);
    return () => clearInterval(id);
  }, [reduced]);

  return (
    <div className="lp-stack" role="group" aria-label="Product preview with sample data">
      {CARDS.map((key, i) => {
        const pos = (i - front + CARDS.length) % CARDS.length;
        const Body = BODY[key];
        return (
          <div key={key} className="lp-stack-card" data-pos={pos} aria-hidden={pos !== 0}>
            <Body />
          </div>
        );
      })}
      <div className="lp-dots" role="tablist" aria-label="Preview">
        {CARDS.map((key, i) => (
          <button key={key} type="button" role="tab" aria-selected={i === front} aria-label={`Show ${key === "editor" ? "live editor" : key === "bug" ? "bug tracker" : "timeline"}`} onClick={() => setFront(i)} />
        ))}
      </div>
    </div>
  );
}
