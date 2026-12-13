import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Button, ThemeToggle } from "../../ui";
import Icon from "../../ui/Icon";
import { colorFor } from "../presence/colors";
import HeroCards from "./HeroCards";
import Mark from "./Mark";
import Scene from "./Scene";
import { enterProgress } from "./motion";
import { smoothScrollTo, useInView, useScrollVar, useScrolled } from "./hooks";
import "./landing.css";

// The sticky product window is the heaviest part of the page; it only loads when its section nears the viewport.
const Showcase = lazy(() => import("./Showcase"));

const STATEMENT = "Group projects run on a chat, a spreadsheet and a separate editor. Codemon puts the code, the people and the progress in one shared place.".split(" ");

const NODES = [
  { label: "Rooms", icon: "users", x: 10, y: 60 },
  { label: "Projects", icon: "folder", x: 25, y: 38 },
  { label: "Teams", icon: "building", x: 41, y: 22 },
  { label: "Milestones", icon: "check", x: 59, y: 22 },
  { label: "Bug tracker", icon: "alert", x: 75, y: 38 },
  { label: "Timeline", icon: "history", x: 90, y: 60 },
];

const FEATURES = [
  { icon: "users", title: "Edit together, live", body: "A shared Monaco editor on a Yjs document. Concurrent edits merge, and every collaborator keeps a colour and a caret label.", span: "wide", visual: "carets" },
  { icon: "building", title: "Roles you can reason about", body: "Owner, admin and member, with one permission table. You can only act on someone of lower rank.", visual: "roles" },
  { icon: "folder", title: "Projects, teams, milestones", body: "Assign teams to projects, give project roles, and watch checklist progress computed from the tasks, not typed in.", visual: "bars" },
  { icon: "alert", title: "A bug workflow with owners", body: "Testers file, people discuss with @mentions, a resolver asks to close, and a lead approves.", span: "wide", visual: "steps" },
  { icon: "history", title: "A timeline of what changed", body: "Filter a project's history by who, what and when, alongside the milestone schedule.", visual: "timeline" },
  { icon: "lock", title: "Invite by link or code", body: "Expiring, use-limited invite links, or an organization code that admins can rotate.", visual: "invite" },
  { icon: "comment", title: "Notifications that find you", body: "@mentions and in-app notifications bring the right person to the right bug.", visual: "notify" },
];

const SECURITY = [
  { icon: "lock", title: "Argon2id passwords", body: "Memory-hard hashing, with hashes upgraded on the next sign-in." },
  { icon: "info", title: "Email one-time codes", body: "Verify an account with a 6-digit code before first use." },
  { icon: "refresh", title: "Per-tab rotating sessions", body: "HttpOnly, SameSite=Strict cookies, so one tab cannot overwrite another." },
  { icon: "users", title: "Access checked per document", body: "Removing a member disconnects their live sockets straight away." },
];

function Reveal({ as = "div", delay = 0, className = "", children, ...rest }) {
  const Tag = as;
  const ref = useInView();
  return <Tag ref={ref} className={`lp-reveal ${className}`} style={{ "--delay": `${delay}ms` }} {...rest}>{children}</Tag>;
}

const go = (id) => (e) => { if (smoothScrollTo(id)) e.preventDefault(); };

function Nav({ onSignIn, onGetStarted }) {
  const scrolled = useScrolled(40);
  return (
    <header className="lp-nav" data-scrolled={scrolled || undefined}>
      <div className="lp-nav-inner">
        <a className="ui-brand" href="#top" aria-label="Codemon home" onClick={go("top")}><Mark /> codemon</a>
        <nav aria-label="Sections" className="lp-nav-links">
          <a href="#collaboration" onClick={go("collaboration")}>Collaboration</a>
          <a href="#features" onClick={go("features")}>Features</a>
          <a href="#workspace" onClick={go("workspace")}>Workspace</a>
          <a href="#security" onClick={go("security")}>Security</a>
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
  // Parallax and fog drift follow scroll through one CSS variable; the layers only translate.
  const ref = useScrollVar((r, vh) => Math.min(1, Math.max(0, -r.top / vh)), { name: "--s", rest: 0 });
  return (
    <section className="lp-hero" id="top" ref={ref}>
      <Scene />
      <div className="lp-fog" aria-hidden="true"><i className="f1" /><i className="f2" /><i className="f3" /></div>
      <div className="lp-hero-copy">
        <p className="lp-eyebrow lp-in" style={{ "--i": 0 }}>Realtime coding for project teams</p>
        <h1 className="lp-in" style={{ "--i": 1 }}>Write code together, <span>in the same moment</span></h1>
        <p className="lp-lede lp-in" style={{ "--i": 2 }}>Codemon is a shared editor with live cursors, plus the projects, teams, milestones and bug tracker your group already needs, under one login.</p>
        <div className="lp-cta lp-in" style={{ "--i": 3 }}>
          <Button variant="primary" onClick={onGetStarted} className="lp-btn-hero">Start building</Button>
          <Button onClick={onSignIn} className="lp-btn-glass">Sign in</Button>
        </div>
      </div>
      <div className="lp-hero-visual lp-in" style={{ "--i": 4 }}><HeroCards /></div>
      <div className="lp-mist" aria-hidden="true" />
    </section>
  );
}

function Statement() {
  const ref = useScrollVar((r, vh) => enterProgress(r.top, r.height, vh, 0.2), { name: "--p", rest: 1 });
  return (
    <section className="lp-statement" ref={ref} style={{ "--n": STATEMENT.length }}>
      <Reveal className="lp-note"><Icon name="info" size={14} /> A note to project teams</Reveal>
      <Reveal as="h2" className="lp-statement-title">Projects need one shared place, not five tabs</Reveal>
      <p className="lp-statement-body" aria-label={STATEMENT.join(" ")}>
        {STATEMENT.map((w, i) => (<span key={i} aria-hidden="true" style={{ "--i": i }}>{w} </span>))}
      </p>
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
        <Reveal as="h2" id="lp-world-title">Everything your team touches, around one editor</Reveal>
      </div>
      <div className="lp-constellation" ref={ref}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          {NODES.map((n, i) => (
            <path key={n.label} className="lp-line" style={{ "--i": i }} vectorEffect="non-scaling-stroke" d={`M${n.x} ${n.y} C${n.x} 80 50 70 50 90`} />
          ))}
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
      <Reveal as="h2" id="lp-feat-title" className="lp-h2">How teams stay in sync</Reveal>
      <div className="lp-grid">
        {FEATURES.map((f, i) => (
          <Reveal key={f.title} as="article" delay={(i % 3) * 70} className={`lp-feature ${f.span === "wide" ? "wide" : ""}`}>
            <span className="lp-ico"><Icon name={f.icon} size={18} /></span>
            <h3>{f.title}</h3>
            <p>{f.body}</p>
            <FeatureVisual kind={f.visual} />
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
        <Reveal as="h2" id="lp-ws-title" className="lp-h2">From first keystroke to shipped milestone</Reveal>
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

function Security() {
  return (
    <section className="lp-section" id="security" aria-labelledby="lp-sec-title">
      <Reveal className="lp-note"><Icon name="lock" size={14} /> Built with care</Reveal>
      <Reveal as="h2" id="lp-sec-title" className="lp-h2">Access that follows the rules you set</Reveal>
      <ul className="lp-sec-grid">
        {SECURITY.map((s, i) => (
          <Reveal key={s.title} as="li" delay={i * 70} className="lp-sec">
            <span className="lp-ico"><Icon name={s.icon} size={18} /></span>
            <h3>{s.title}</h3>
            <p>{s.body}</p>
          </Reveal>
        ))}
      </ul>
    </section>
  );
}

function Closing({ onGetStarted, onSignIn }) {
  return (
    <section className="lp-closing" aria-labelledby="lp-close-title">
      <Scene variant="closing" />
      <div className="lp-closing-copy">
        <Reveal as="h2" id="lp-close-title">Bring your team into the same file</Reveal>
        <Reveal as="p" delay={80}>Create an account, make an organization, and share the invite link.</Reveal>
        <Reveal className="lp-cta" delay={160}>
          <Button variant="primary" onClick={onGetStarted} className="lp-btn-hero">Create your account</Button>
          <Button onClick={onSignIn} className="lp-btn-glass">Sign in</Button>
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
        <span className="ui-brand"><Mark /> codemon</span>
        <span>A realtime collaborative workspace for student and faculty teams.</span>
      </footer>
    </div>
  );
}
