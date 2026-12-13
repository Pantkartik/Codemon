import { useEffect, useState } from "react";
import { Banner, Button, Field, ThemeToggle, useShake } from "../../ui";
import { authRules, validateAll } from "../../ui/validate";

/**
 * Sign in, create account and one-time-code steps. State and network calls stay in App;
 * this component owns presentation, field-level validation and the failure shake.
 */
export default function AuthScreen({
  mode, onModeChange, step, identifier, onIdentifier, email, onEmail, password, onPassword,
  otp, onOtp, pendingEmail, error, message, busy, onSubmit, onVerify, onResend, onBack, onHome,
}) {
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const { ref: cardRef, shake } = useShake();

  const values = mode === "register" ? { username: identifier, email, password } : { identifier, password };
  const errors = validateAll(values, authRules(mode));
  const show = (name) => (submitted || touched[name]) && errors[name];
  const blur = (name) => () => setTouched((t) => ({ ...t, [name]: true }));

  // Reset what has been "seen" when switching tabs so a fresh form is not covered in red.
  useEffect(() => { setTouched({}); setSubmitted(false); }, [mode]);
  // A server-side failure shakes the card once, in addition to the message.
  useEffect(() => { if (error) shake(); }, [error, shake]);

  const submit = (e) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length) { shake(); return; }
    onSubmit(e);
  };

  return (
    <main className="ui-page">
      {onHome && <div style={{ position: "absolute", top: 12, left: 12 }}><Button variant="ghost" size="sm" icon="arrow-left" onClick={onHome}>Home</Button></div>}
      <div style={{ position: "absolute", top: 12, right: 12 }}><ThemeToggle /></div>
      <div className="ui-auth">
        <div className="ui-card ui-auth-card ui-enter" ref={cardRef}>
          <div className="ui-auth-head">
            <div className="ui-brand-mark lg" aria-hidden="true">m</div>
            <h1>{step === "otp" ? "Check your email" : "Welcome to codemon"}</h1>
            <p>{step === "otp" ? <>Enter the 6-digit code sent to <strong style={{ color: "var(--text)" }}>{pendingEmail}</strong>.</> : "Sign in to build and collaborate with your team."}</p>
          </div>

          {step === "credentials" ? (
            <>
              <div className="ui-segmented" role="tablist" aria-label="Account" style={{ "--index": mode === "register" ? 1 : 0 }}>
                <button type="button" role="tab" aria-selected={mode === "login"} onClick={() => onModeChange("login")}>Sign in</button>
                <button type="button" role="tab" aria-selected={mode === "register"} onClick={() => onModeChange("register")}>Create account</button>
              </div>
              <form onSubmit={submit} noValidate>
                {error && <Banner tone="danger" className="ui-mb ui-enter">{error}</Banner>}
                {message && !error && <Banner tone="success" className="ui-mb ui-enter">{message}</Banner>}
                {mode === "register" ? (
                  <>
                    <Field label="Username" value={identifier} onChange={(e) => onIdentifier(e.target.value)} onBlur={blur("username")} error={show("username")} placeholder="alex_dev" autoComplete="username" maxLength={24} />
                    <Field label="Email" type="email" value={email} onChange={(e) => onEmail(e.target.value)} onBlur={blur("email")} error={show("email")} placeholder="you@example.com" autoComplete="email" />
                  </>
                ) : (
                  <Field label="Email or username" value={identifier} onChange={(e) => onIdentifier(e.target.value)} onBlur={blur("identifier")} error={show("identifier")} placeholder="you@example.com" autoComplete="username" />
                )}
                <Field label="Password" type="password" value={password} onChange={(e) => onPassword(e.target.value)} onBlur={blur("password")} error={show("password")} hint={mode === "register" ? "At least 8 characters." : undefined} autoComplete={mode === "register" ? "new-password" : "current-password"} maxLength={128} />
                <Button type="submit" variant="primary" block loading={busy} style={{ marginTop: 8, minHeight: 40 }}>
                  {busy ? (mode === "register" ? "Creating account" : "Signing in") : mode === "register" ? "Create account" : "Continue"}
                </Button>
              </form>
            </>
          ) : (
            <form onSubmit={onVerify}>
              {error && <Banner tone="danger" className="ui-mb ui-enter">{error}</Banner>}
              {message && !error && <Banner tone="success" className="ui-mb ui-enter">{message}</Banner>}
              <Field label="Verification code" inputClassName="ui-code-input" value={otp} onChange={(e) => onOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} required pattern="\d{6}" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" autoFocus />
              <Button type="submit" variant="primary" block loading={busy} disabled={otp.length !== 6} style={{ minHeight: 40 }}>Verify and continue</Button>
              <div className="ui-auth-links">
                <button type="button" className="ui-link" onClick={onResend}>Resend code</button>
                <button type="button" className="ui-link" data-quiet onClick={onBack}>Back to sign in</button>
              </div>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
