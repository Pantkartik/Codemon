import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Button, ThemeToggle } from "../../ui";
import Icon from "../../ui/Icon";
import { colorFor } from "../presence/colors";
import HeroCards from "./HeroCards";
import Mark from "./Mark";
import Scene from "./Scene";
import { stickyProgress } from "./motion";
import { smoothScrollTo, useInView, usePointerVars, useScrollVar, useScrolled } from "./hooks";
import "./landing.css";

// The sticky product window is the heaviest part of the page; it only loads when its section nears the viewport.
const Showcase = lazy(() => import("./Showcase"));

const STATEMENT = "Group projects run on a chat, a spreadsheet and a separate editor. Codemon puts the code, the people and the progress in one shared place.".split(" ");

const HILITE = new Set(STATEMENT.map((w, i) => (/^Codemon$/.test(w) ? i : -1)).filter((i) => i >= 0).concat(STATEMENT.length - 3, STATEMENT.length - 2, STATEMENT.length - 1));

const NODES = [
  { label: "Rooms", icon: "users", x: 10, y: 60 },
  { label: "Projects", icon: "folder", x: 25, y: 38 },
  { label: "Teams", icon: "building", x: 41, y: 22 },
  { label: "Milestones", icon: "check", x: 59, y: 22 },
  { label: "Bug tracker", icon: "alert", x: 75, y: 38 },
  { label: "Timeline", icon: "history", x: 90, y: 60 },
];

const FEATURES = [
  { hue: 262, icon: "users", title: "Edit together, live", body: "A shared Monaco editor on a Yjs document. Concurrent edits merge, and every collaborator keeps a colour and a caret label.", span: "wide", visual: "carets" },
  { hue: 200, icon: "building", title: "Roles you can reason about", body: "Owner, admin and member, with one permission table. You can only act on someone of lower rank.", visual: "roles" },
  { hue: 152, icon: "folder", title: "Projects, teams, milestones", body: "Assign teams to projects, give project roles, and watch checklist progress computed from the tasks, not typed in.", visual: "bars" },
  { hue: 28, icon: "alert", title: "A bug workflow with owners", body: "Testers file, people discuss with @mentions, a resolver asks to close, and a lead approves.", span: "wide", visual: "steps" },
  { hue: 330, icon: "history", title: "A timeline of what changed", body: "Filter a project's history by who, what and when, alongside the milestone schedule.", visual: "timeline" },
  { hue: 48, icon: "lock", title: "Invite by link or code", body: "Expiring, use-limited invite links, or an organization code that admins can rotate.", visual: "invite" },
  { hue: 176, icon: "comment", title: "Notifications that find you", body: "@mentions and in-app notifications bring the right person to the right bug.", visual: "notify" },
];

const SECURITY = [
  { hue: 262, icon: "lock", title: "Argon2id passwords", body: "Memory-hard hashing, with hashes upgraded on the next sign-in." },
  { hue: 200, icon: "info", title: "Email one-time codes", body: "Verify an account with a 6-digit code before first use." },
  { hue: 152, icon: "refresh", title: "Per-tab rotating sessions", body: "HttpOnly, SameSite=Strict cookies, so one tab cannot overwrite another." },
  { hue: 28, icon: "users", title: "Access checked per document", body: "Removing a member disconnects their live sockets straight away." },
];

function Reveal({ as = "div", delay = 0, className = "", children, ...rest }) {
  const Tag = as;
  const ref = useInView();
  return <Tag ref={ref} className={`lp-reveal ${className}`} style={{ "--delay": `${delay}ms` }} {...rest}>{children}</Tag>;
}

/**
 * Headline text that rises out of a mask one word at a time. `intro` plays on load (hero); otherwise it plays when scrolled into view.
 * The words are aria-hidden and the element carries the full text, so assistive tech reads one clean heading.
 */
function Split({ as = "h2", lines, className = "", intro = false, base = 0, ...rest }) {
  const Tag = as;
  const ref = useInView();
  let n = 0;
  return (
    <Tag ref={intro ? undefined : ref} className={`lp-split ${intro ? "lp-split-intro" : ""} ${className}`} aria-label={lines.join(" ")} style={{ "--base": `${base}ms` }} {...rest}>
      {lines.map((line) => (
        <span className="lp-line" key={line} aria-hidden="true">
          {line.split(" ").map((w) => { n += 1; return <span className="lp-w" key={`${w}${n}`}><span style={{ "--i": n }}>{w}&nbsp;</span></span>; })}
        </span>
      ))}
    </Tag>
  );
}

/** A card that follows the pointer with a soft spotlight (a transform on a pseudo-element, never layout). */
function Spot({ as = "div", className = "", children, ...rest }) {
  const Tag = as;
  const ref = usePointerVars();
  return <Tag ref={ref} className={`lp-spot ${className}`} {...rest}>{children}</Tag>;
}

const go = (id) => (e) => { if (smoothScrollTo(id)) e.preventDefault(); };

const SPY = ["collaboration", "features", "workspace", "security"];

/** Marks the nav link of the section crossing the middle of the viewport. */
function useScrollSpy() {
  const [id, setId] = useState(null);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const seen = new Set();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => (e.isIntersecting ? seen.add(e.target.id) : seen.delete(e.target.id)));
      setId(SPY.find((s) => seen.has(s)) ?? null);
    }, { rootMargin: "-45% 0px -50% 0px" });
    SPY.forEach((s) => { const el = document.getElementById(s); if (el) io.observe(el); });
    return () => io.disconnect();
  }, []);
  return id;
}

function Nav({ onSignIn, onGetStarted }) {
  const scrolled = useScrolled(40);
  const active = useScrollSpy();
  return (
    <header className="lp-nav" data-scrolled={scrolled || undefined}>
      <div className="lp-nav-inner">
        <a className="ui-brand" href="#top" aria-label="Codemon home" onClick={go("top")}><Mark /> codemon</a>
        <nav aria-label="Sections" className="lp-nav-links">
          <a href="#collaboration" onClick={go("collaboration")} aria-current={active === "collaboration" ? "true" : undefined}>Collaboration</a>
          <a href="#features" onClick={go("features")} aria-current={active === "features" ? "true" : undefined}>Features</a>
          <a href="#workspace" onClick={go("workspace")} aria-current={active === "workspace" ? "true" : undefined}>Workspace</a>
          <a href="#security" onClick={go("security")} aria-current={active === "security" ? "true" : undefined}>Security</a>
        </nav>
        <div className="lp-nav-actions">
          <ThemeToggle />
          <Button variant="ghost" size="sm" onClick={onSignIn}>Sign in</Button>
          <Button variant="primary" size="sm" onClick={onGetStarted}>Get started</Button>
        </div>
      </div>
    </header>
  );
}

function Hero({ onGetStarted, onSignIn }) {
  // The hero is a pinned stage: the page scrolls through it (--p 0..1) while the scene moves like a camera travelling forward.
  const ref = useScrollVar((r, vh) => (r.height > vh * 1.3 ? stickyProgress(r.top, r.height, vh) : Math.min(1, Math.max(0, -r.top / r.height))), { name: "--p", rest: 0 });
  const tilt = usePointerVars();
  return (
    <section className="lp-hero" id="top" ref={ref}>
      <div className="lp-hero-stage">
        <Scene />
        <div className="lp-hero-copy">
          <p className="lp-eyebrow lp-in" style={{ "--i": 0 }}>Realtime coding for project teams</p>
          <Split as="h1" intro base={500} lines={["Write code together,", "in the same moment"]} />
          <p className="lp-lede lp-in" style={{ "--i": 3 }}>A shared editor with live cursors, plus the projects, teams, milestones and bug tracker your group already needs, under one login.</p>
          <div className="lp-cta lp-in" style={{ "--i": 4 }}>
            <Button variant="primary" onClick={onGetStarted} className="lp-btn-hero">Start building</Button>
            <Button onClick={onSignIn} className="lp-btn-glass">Sign in</Button>
          </div>
        </div>
        <div className="lp-hero-visual" ref={tilt}><div className="lp-in" style={{ "--i": 6 }}><HeroCards /></div></div>
        <div className="lp-hero-fade" aria-hidden="true" />
      </div>
    </section>
  );
}

function Statement() {
  const ref = useScrollVar((r, vh) => stickyProgress(r.top, r.height, vh), { name: "--p", rest: 1 });
  return (
    <section className="lp-statement" ref={ref} style={{ "--n": STATEMENT.length }} aria-labelledby="lp-state-title">
      <div className="lp-statement-pin">
        <div className="lp-aurora" aria-hidden="true"><i /><i /><i /></div>
        <Reveal className="lp-note"><Icon name="info" size={14} /> A note to project teams</Reveal>
        <h2 id="lp-state-title" className="lp-statement-body" aria-label={STATEMENT.join(" ")}>
          {STATEMENT.map((w, i) => (<span key={i} aria-hidden="true" className={HILITE.has(i) ? "hl" : undefined} style={{ "--i": i }}>{w} </span>))}
        </h2>
      </div>
    </section>
  );
}

function Constellation() {
  const ref = useInView({ margin: "0px 0px -20% 0px" });
  return (
    <section className="lp-world" id="collaboration" aria-labelledby="lp-world-title">
      <Scene variant="lake" />
      <div className="lp-world-head">
        <Reveal className="lp-note light">How it fits together</Reveal>
        <Split id="lp-world-title" lines={["Everything your team touches,", "around one editor"]} />
      </div>
      <div className="lp-constellation" ref={ref}>
        <svg viewBox="0 0 1000 500" aria-hidden="true" focusable="false">
          {NODES.map((n, i) => {
            const x = n.x * 10; const y = n.y * 5;
            const d = `M${x} ${y} C${x} 400 500 340 500 450`;
            return (
              <g key={n.label} style={{ "--i": i }}>
                <path className="lp-line" pathLength="1" d={d} />
                <path className="lp-pulse" pathLength="1" d={d} />
              </g>
            );
          })}
        </svg>
        <ul>
          {NODES.map((n, i) => (
            <li key={n.label} style={{ left: `${n.x}%`, top: `${n.y}%`, "--i": i }}><Icon name={n.icon} size={14} />{n.label}</li>
          ))}
        </ul>
        <div className="lp-hub"><Mark size="lg" /></div>
      </div>
      <p className="lp-world-caption">One identity, one permission model, one timeline.</p>
    </section>
  );
}

function FeatureVisual({ kind }) {
  if (kind === "carets") {
    return (
      <div className="lp-mini-carets" aria-hidden="true">
        <code><span className="l">const room = join(code);</span><span className="l">room.on("edit", sync);</span></code>
        <span className="lp-caret c1" style={{ "--c": colorFor("asha"), "--col": 24, "--row": 0 }}><em>Asha</em></span>
        <span className="lp-caret c2" style={{ "--c": colorFor("rohan"), "--col": 22, "--row": 1 }}><em>Rohan</em></span>
      </div>
    );
  }
  if (kind === "bars") {
    return (
      <div className="lp-mini" aria-hidden="true">
        <div className="lp-mini-row"><span>Beta release</span><b>72%</b></div>
        <div className="lp-bar big"><i /></div>
      </div>
    );
  }
  if (kind === "steps") {
    return <div className="lp-steps" aria-hidden="true"><span data-done>Open</span><span data-done>In progress</span><span data-now>In review</span><span>Closed</span></div>;
  }
  if (kind === "roles") {
    return (
      <ul className="lp-mini lp-roles" aria-hidden="true">
        {[["Owner", 3], ["Admin", 2], ["Member", 1]].map(([n, r]) => (<li key={n}><span>{n}</span><i style={{ "--r": r }} /></li>))}
      </ul>
    );
  }
  if (kind === "timeline") {
    return (
      <ol className="lp-mini lp-mini-tl" aria-hidden="true">
        {["asha", "rohan", "meera"].map((w) => (<li key={w}><i style={{ background: colorFor(w) }} /><span /></li>))}
      </ol>
    );
  }
  if (kind === "invite") {
    return <div className="lp-mini lp-code-chip" aria-hidden="true"><code>ATLAS-7K2Q</code><span>Rotate</span></div>;
  }
  if (kind === "notify") {
    return <div className="lp-mini lp-mention" aria-hidden="true"><span style={{ "--c": colorFor("asha") }}>@asha</span> can you check the refresh path?</div>;
  }
  return null;
}

function Features() {
  return (
    <section className="lp-section" id="features" aria-labelledby="lp-feat-title">
      <Reveal className="lp-note"><Icon name="check" size={14} /> What is inside</Reveal>
      <Split id="lp-feat-title" className="lp-h2" lines={["How teams stay in sync"]} />
      <div className="lp-grid">
        {FEATURES.map((f, i) => (
          <Reveal key={f.title} delay={(i % 3) * 80} className={`lp-cell ${f.span === "wide" ? "wide" : ""}`}>
            <Spot as="article" className="lp-feature" style={{ "--h": f.hue }}>
              <span className="lp-ico"><Icon name={f.icon} size={18} /></span>
              <h3>{f.title}</h3>
              <p>{f.body}</p>
              <FeatureVisual kind={f.visual} />
            </Spot>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function Workspace() {
  const [near, setNear] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (typeof IntersectionObserver === "undefined") { setNear(true); return undefined; }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setNear(true); io.disconnect(); } }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <section className="lp-workspace" id="workspace" aria-labelledby="lp-ws-title">
      <div className="lp-workspace-head">
        <Reveal className="lp-note"><Icon name="folder-open" size={14} /> One workspace</Reveal>
        <Split id="lp-ws-title" className="lp-h2" lines={["From first keystroke", "to shipped milestone"]} />
        <Reveal as="p" className="lp-sub">Scroll to move through the editor, projects, bugs and timeline. Sample data shown.</Reveal>
      </div>
      <div ref={ref} className="lp-showcase-slot">
        {near ? (
          <Suspense fallback={<div className="lp-showcase-fallback" aria-busy="true" />}><Showcase /></Suspense>
        ) : <div className="lp-showcase-fallback" />}
      </div>
    </section>
  );
}

function ShieldArt() {
  return (
    <svg className="lp-shield" viewBox="0 0 240 280" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="lp-sh-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--accent)" stopOpacity="0.9" /><stop offset="1" stopColor="#c46bd8" stopOpacity="0.75" /></linearGradient>
        <radialGradient id="lp-sh-r" cx="50%" cy="38%" r="60%"><stop offset="0" stopColor="var(--accent)" stopOpacity="0.28" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></radialGradient>
      </defs>
      <circle cx="120" cy="130" r="120" fill="url(#lp-sh-r)" />
      <g className="lp-orbit"><circle cx="120" cy="130" r="108" fill="none" stroke="var(--line-strong)" strokeDasharray="2 7" /><circle cx="228" cy="130" r="4.5" fill="#7ee2a8" /></g>
      <g className="lp-orbit lp-orbit-b"><circle cx="120" cy="130" r="84" fill="none" stroke="var(--line)" /><circle cx="36" cy="130" r="3.5" fill="var(--accent)" /></g>
      <path className="lp-shield-body" d="M120 34 190 60v62c0 44-30 76-70 96-40-20-70-52-70-96V60z" fill="var(--surface)" stroke="url(#lp-sh-g)" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M120 50 174 70v52c0 34-22 60-54 78-32-18-54-44-54-78V70z" fill="url(#lp-sh-g)" opacity="0.14" />
      <rect x="96" y="112" width="48" height="38" rx="9" fill="url(#lp-sh-g)" />
      <path className="lp-shackle" d="M104 112v-11a16 16 0 0 1 32 0v11" fill="none" stroke="url(#lp-sh-g)" strokeWidth="6" strokeLinecap="round" />
      <circle cx="120" cy="128" r="5" fill="var(--surface)" /><rect x="118" y="130" width="4" height="12" rx="2" fill="var(--surface)" />
    </svg>
  );
}

function Security() {
  return (
    <section className="lp-section" id="security" aria-labelledby="lp-sec-title">
      <div className="lp-sec-wrap">
        <div className="lp-sec-intro">
          <Reveal className="lp-note"><Icon name="lock" size={14} /> Built with care</Reveal>
          <Split id="lp-sec-title" className="lp-h2" lines={["Access that follows", "the rules you set"]} />
          <Reveal as="p" className="lp-sub" delay={120}>Sign-in, sessions and document access are checked on the server, not just hidden in the interface.</Reveal>
          <Reveal delay={200}><ShieldArt /></Reveal>
        </div>
        <ul className="lp-sec-grid">
          {SECURITY.map((s, i) => (
            <Reveal key={s.title} as="li" delay={i * 80} className="lp-cell">
              <Spot className="lp-sec" style={{ "--h": s.hue }}>
                <span className="lp-ico"><Icon name={s.icon} size={18} /></span>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </Spot>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Closing({ onGetStarted, onSignIn }) {
  return (
    <section className="lp-closing" aria-labelledby="lp-close-title">
      <Scene variant="closing" />
      <div className="lp-closing-copy">
        <Split id="lp-close-title" lines={["Bring your team", "into the same file"]} />
        <Reveal as="p" delay={80}>Create an account, make an organization, and share the invite link.</Reveal>
        <Reveal className="lp-cta" delay={160}>
          <Button variant="primary" onClick={onGetStarted} className="lp-btn-hero">Create your account</Button>
          <Button onClick={onSignIn} className="lp-btn-glass">Sign in</Button>
        </Reveal>
        <Reveal className="lp-presence" delay={240}>
          <span className="lp-avatars" aria-hidden="true">{["asha", "rohan", "meera", "dev"].map((w) => <i key={w} style={{ background: colorFor(w) }}>{w[0].toUpperCase()}</i>)}</span>
          <span>Asha, Rohan and 2 others are editing <code>session.js</code></span>
        </Reveal>
      </div>
    </section>
  );
}

export default function Landing({ onSignIn, onGetStarted }) {
  return (
    <div className="lp">
      <a className="lp-skip" href="#features" onClick={go("features")}>Skip to content</a>
      <Nav onSignIn={onSignIn} onGetStarted={onGetStarted} />
      <main>
        <Hero onGetStarted={onGetStarted} onSignIn={onSignIn} />
        <Statement />
        <Constellation />
        <Features />
        <Workspace />
        <Security />
        <Closing onGetStarted={onGetStarted} onSignIn={onSignIn} />
      </main>
      <footer className="lp-footer">
        <div className="lp-footer-grid">
          <div className="lp-footer-brand">
            <span className="ui-brand"><Mark /> codemon</span>
            <p>A realtime collaborative workspace for student and faculty project teams.</p>
          </div>
          <nav aria-label="Product">
            <h4>Product</h4>
            <a href="#collaboration" onClick={go("collaboration")}>Collaboration</a>
            <a href="#features" onClick={go("features")}>Features</a>
            <a href="#workspace" onClick={go("workspace")}>Workspace</a>
            <a href="#security" onClick={go("security")}>Security</a>
          </nav>
          <nav aria-label="Account">
            <h4>Account</h4>
            <button type="button" onClick={onSignIn}>Sign in</button>
            <button type="button" onClick={onGetStarted}>Create account</button>
            <a href="https://github.com/Pantkartik/Codemon" target="_blank" rel="noreferrer noopener">Source on GitHub</a>
          </nav>
        </div>
        <div className="lp-footer-base"><span>Built for learning and project work.</span><a href="#top" onClick={go("top")}>Back to top ↑</a></div>
      </footer>
    </div>
  );
}
