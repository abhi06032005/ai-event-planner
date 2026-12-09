"use client";
import { useState, type FormEvent } from "react";
import { AudioLines, LockKeyhole, ArrowRight } from "lucide-react";
import type { useEvents } from "./use-events";

export function LoginGate({store}: {store: ReturnType<typeof useEvents>}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const result = await store.authenticate(mode, username, password);
    if (result) setError(result);
    else setPassword("");
  }
  return <main className="login-shell">
    <div className="login-layout">
      <section className="login-intro">
        <div className="login-brand"><AudioLines size={24}/> EventPilot AI</div>
        <h1>Plan better.<br/>Together.</h1>
        <p>Talk or type naturally. Your three AI agents turn event details into budgets, schedules and actionable plans.</p>
        <p><LockKeyhole size={15}/> Your saved events stay in your own account.</p>
      </section>
      <section className="login-box" aria-label="Account access">
        {!store.ready && !store.authBusy ? <><h2>Opening your workspace…</h2><p role="status">Checking your session.</p></> : <>
          <h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2>
          <p>{mode === "login" ? "Sign in to start planning." : "Choose a username and password. No email needed."}</p>
          <form onSubmit={submit}>
            <label>Username<input name="username" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required minLength={3} maxLength={32} pattern="[A-Za-z0-9_\\-]+" placeholder="Your username"/></label>
            <label>Password<input name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={e => setPassword(e.target.value)} required minLength={6} maxLength={100} placeholder="At least 6 characters"/></label>
            {(error || store.error) && <p className="login-error" role="alert">{error || store.error}</p>}
            <button type="submit" className="login-submit" disabled={store.authBusy}>{store.authBusy ? "Connecting…" : mode === "login" ? "Sign in" : "Create account"} <ArrowRight size={16}/></button>
          </form>
          <button className="login-switch" type="button" disabled={store.authBusy} onClick={() => {setMode(mode === "login" ? "register" : "login"); setError("");}}>{mode === "login" ? "New here? Create account" : "Already registered? Sign in"}</button>
          {store.error && <button type="button" className="login-switch" onClick={store.retry}>Retry connection</button>}
        </>}
      </section>
    </div>
  </main>;
}
