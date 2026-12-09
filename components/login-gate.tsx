"use client";
import { useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowRight, AudioLines, Eye, EyeOff, LockKeyhole, UserRound } from "lucide-react";
import { Mascot } from "./agents/mascot";
import { agentIds } from "./agents/personas";
import { LandingShowcase } from "./landing-showcase";
import type { useEvents } from "./use-events";

export function LoginGate({store}: {store: ReturnType<typeof useEvents>}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const usernameRef = useRef<HTMLInputElement>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const result = await store.authenticate(mode, username, password);
    if (result) setError(result);
    else setPassword("");
  }
  function focusAuth() {
    const input = usernameRef.current;
    if (!input) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    input.scrollIntoView({behavior: reduced ? "auto" : "smooth", block: "center"});
    input.focus({preventScroll: true});
  }
  return <main className="login-shell">
    <header className="login-top">
      <div className="login-brand"><span><AudioLines size={20} aria-hidden="true"/></span> EventPilot <em>AI</em></div>
      <a className="login-example" href="#verified-example">Verified example <ArrowDown size={15} aria-hidden="true"/></a>
    </header>
    <div className="login-layout">
      <section className="login-intro" aria-labelledby="login-title">
        <div className="login-crew" aria-hidden="true">
          {agentIds.map(agent => <span key={agent} data-agent={agent}><Mascot agent={agent}/></span>)}
        </div>
        <h1 id="login-title">Good events start<br className="login-title-break"/> with <em>a brief.</em></h1>
        <p>Speak or type your event idea. Three AI agents turn it into a checked budget, schedule, and checklist.</p>
        <a className="login-tour-link" href="#product-tour">See how it works <ArrowDown size={15} aria-hidden="true"/></a>
      </section>
      <section className="login-box" aria-label="Account access">
        <div className="login-lock" aria-hidden="true"><LockKeyhole size={19}/></div>
        {!store.ready && !store.authBusy ? <><h2>Opening your workspace…</h2><p role="status">Checking your session.</p></> : <>
          <div className="login-box-heading" key={mode}>
            <h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2>
            <p>{mode === "login" ? "Sign in to your planning workspace." : "Choose a username and password. No email needed."}</p>
          </div>
          <form onSubmit={submit} aria-busy={store.authBusy}>
            <label className="login-label" htmlFor="account-username">Username</label>
            <div className="login-field">
              <UserRound size={16} aria-hidden="true"/>
              <input id="account-username" ref={usernameRef} name="username" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required minLength={3} maxLength={32} pattern={"[A-Za-z0-9_\\-]+"} placeholder="Your username"/>
            </div>
            <label className="login-label" htmlFor="account-password">Password</label>
            <div className="login-field">
              <LockKeyhole size={16} aria-hidden="true"/>
              <input id="account-password" name="password" type={showPassword ? "text" : "password"} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={e => setPassword(e.target.value)} required minLength={6} maxLength={100} placeholder={mode === "login" ? "Your password" : "At least 6 characters"}/>
              <button type="button" className="login-password-toggle" aria-controls="account-password" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(value => !value)}>
                {showPassword ? <EyeOff size={17} aria-hidden="true"/> : <Eye size={17} aria-hidden="true"/>}
              </button>
            </div>
            {(error || store.error) && <p className="login-error" role="alert">{error || store.error}</p>}
            <button type="submit" className="login-submit" disabled={store.authBusy}>{store.authBusy ? "Connecting…" : mode === "login" ? "Sign in" : "Create account"} <ArrowRight size={17} aria-hidden="true"/></button>
          </form>
          <button className="login-switch" type="button" disabled={store.authBusy} onClick={() => {setMode(mode === "login" ? "register" : "login"); setShowPassword(false); setError("");}}>{mode === "login" ? <>New here? <strong>Create account</strong></> : <>Already registered? <strong>Sign in</strong></>}</button>
          {store.error && <button type="button" className="login-switch" onClick={store.retry}>Retry connection</button>}
        </>}
      </section>
    </div>
    <LandingShowcase mode="gate" onFocusAuth={focusAuth}/>
  </main>;
}
