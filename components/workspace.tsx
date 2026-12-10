"use client";

import {
  AlertTriangle,
  ArrowRight,
  AudioLines,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Compass,
  FolderOpen,
  LogIn,
  LogOut,
  Mic,
  Plus,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  User,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AgentPanel } from "./agents/activity";
import { useAssistant } from "./assistant/assistant-provider";
import { Dashboard, PlanDiff } from "./dashboard/dashboard";
import { EventForm } from "./planner/event-form";
import { ReplanRequest, validRequirements, type Requirements } from "@/lib/schemas/plan";
import { replacePlan, type LocalEvent } from "@/lib/storage/events";
import { currencies, dateLabel, eventTypes, localDate, money, toMinor } from "@/lib/utils/format";

function offsetLocalDate(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWeekendDate() {
  const d = new Date();
  const diff = (6 - d.getDay() + 7) % 7 || 7;
  return offsetLocalDate(diff);
}

export function Workspace() {
  const {
    eventsStore: store,
    currentEvent: current,
    screen,
    setScreen,
    tab,
    setTab,
    draft,
    setDraft,
    proposal,
    setProposal,
    busy,
    activity,
    setActivity,
    partialDraft,
    notice,
    setNotice,
    runMultiAgentPlan,
    cancelActiveWork,
    assistantState,
    conversation,
    resetChat,
    recording,
    autoNavigate,
    setAutoNavigate,
    muted,
    setMuted,
    pendingConfirmation,
    guardrailChecks,
    guardrailSummary,
    dismissGuardrailChecks,
    clarification,
    clearClarification,
    undoStack,
    assistantError,
    sendAssistantText,
    toggleFloatingVoice,
    undoLast,
    resolvePending,
  } = useAssistant();

  const {events, select, save, remove, ready, user, authBusy, authenticate, logout} = store;
  const [planFeedback, setPlanFeedback] = useState("");
  const [typed, setTyped] = useState("");
  const [showBriefFields, setShowBriefFields] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authUsername, setAuthUsername] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError("");
    const err = await authenticate(authMode, authUsername, authPassword);
    if (err) {
      setAuthError(err);
      return;
    }
    setAuthOpen(false);
    setAuthPassword("");
    setNotice("");
    setProposal(undefined);
    setDraft(undefined);
    setActivity([]);
    dismissGuardrailChecks();
    clearClarification();
  }

  function open(event?: LocalEvent) {
    if (busy) return;
    resetChat();
    select(event?.id);
    setTyped("");
    setShowBriefFields(false);
    setPlanFeedback("");
    setDraft(undefined);
    setProposal(undefined);
    setNotice("");
    setActivity([]);
    setTab("Overview");
  }

  function navigate(next: "new" | "events") {
    if (busy) return;
    open();
    setScreen(next);
  }

  async function generateFromForm(requirements: Requirements) {
    if (busy) return;
    setPlanFeedback("");
    const result = await runMultiAgentPlan({requirements, today: localDate()});
    if (!result.plan) return;
    const id = crypto.randomUUID();
    save({
      id,
      name: requirements.name || requirements.type,
      plan: result.plan,
      expenses: [],
      versions: [],
      activity: result.activity,
    });
    select(id);
    setDraft(undefined);
    setTab("Overview");
    setPlanFeedback(result.plan.status === "approved" ? "Your plan is ready." : "Plan created. Review findings in Risks & audit.");
  }

  function acceptProposal() {
    if (!current || current.id !== proposal?.id) return;
    save({...replacePlan(current, proposal.plan), activity: proposal.activity});
    setProposal(undefined);
    setTab("Overview");
    setPlanFeedback("Changes saved.");
  }

  function submitCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped("");
    setPlanFeedback("");
    void sendAssistantText(text);
  }

  const latest = activity.at(-1);

  const isListening = recording.status === "recording" || recording.status === "opening";
  const isBusyState =
    busy ||
    assistantState === "transcribing" ||
    assistantState === "processing" ||
    assistantState === "executing";

  const statusText: Record<typeof assistantState, string> = {
    idle: "",
    opening: "Opening microphone…",
    listening: "Listening (auto-sends on pause)",
    transcribing: "Transcribing…",
    processing: "Thinking…",
    executing: "Applying changes…",
    speaking: "Speaking reply",
    "awaiting-confirmation": "Awaiting confirmation",
    error: "Action needed",
  };

  const fields = draft
    ? [
        {label: "Event", value: draft.type, icon: Sparkles},
        {label: "Date", value: draft.date, icon: CalendarDays},
        {label: "Guests", value: draft.guests, icon: Plus},
        {label: "Budget", value: draft.budget ? money(draft.budget, draft.currency ?? "INR") : undefined, icon: CircleHelp},
      ]
    : [];
  const nextField = fields.findIndex(field => !field.value);
  const intakeVisible = !!draft && !current && !busy;
  const emptyChat = !current && !draft && !busy && !conversation.length;

  const intakePanelRef = useRef<HTMLElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const confirmationRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const thread = conversationRef.current;
    if (!thread) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    thread.scrollTo({top: thread.scrollHeight, behavior: reduced ? "auto" : "smooth"});
  }, [conversation, busy, isBusyState, assistantState]);
  useEffect(() => {
    const target = intakeVisible ? intakePanelRef.current : null;
    if (!target || target.getBoundingClientRect().top < window.innerHeight * .65) return;
    target.scrollIntoView({block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});
  }, [intakeVisible]);
  const capturedCount = fields.filter(field => !!field.value).length;
  const liveSections = ["budget", "schedule", "checklist"] as const;
  const liveSteps = [
    !!partialDraft?.overview,
    ...liveSections.map(section => {
      const recent = activity.findLast(item => item.section === section);
      const revising = recent?.kind === "revision" || (recent?.kind === "started" && recent.status === "revising") || recent?.kind === "issue";
      return !!partialDraft?.[section] && !revising;
    }),
    partialDraft?.status === "approved",
  ];
  const readyStepCount = liveSteps.filter(Boolean).length;
  const liveProgressPct = busy
    ? Math.round((readyStepCount / liveSteps.length) * 100)
    : Math.round((capturedCount / 4) * 100);
  const draftReady = !!draft && validRequirements(localDate()).safeParse(draft).success;
  const activeDraftField =
    nextField === 0 ? "type" :
    nextField === 1 ? "date" :
    nextField === 2 ? "guests" :
    nextField === 3 ? "budget" : undefined;
  const handledByDraftPanel = intakeVisible && !!clarification?.field && clarification.field === activeDraftField;
  const showHeroClarification = !busy && !pendingConfirmation && !!clarification?.choices?.length && !handledByDraftPanel;
  const confirmationIssues = pendingConfirmation?.guardrailChecks?.filter(check => check.status !== "passed") ?? [];
  const budgetReview = pendingConfirmation?.budgetReview;
  const reviewCurrency = current?.plan.requirements.currency ?? "INR";
  useEffect(() => {
    const dialog = confirmationRef.current;
    if (!pendingConfirmation || budgetReview || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [pendingConfirmation, budgetReview]);

  const micButtonLabel = isListening
    ? "Stop & send"
    : current
      ? "Voice update"
      : "Start speaking";


  const voicePanel = (
    <section className={`planning-chat no-print${emptyChat ? " planning-chat-empty" : ""}`} aria-label="Voice assistant">
      {emptyChat ? (
        <div className="planning-welcome">
          <h1>What are you planning?</h1>
          <p className="voice-reply">Tell me the occasion, date, guest count, and budget.</p>
        </div>
      ) : !current && <h1 className="planning-title">{busy ? "Building your plan" : "Event brief"}</h1>}

      {conversation.length > 0 && (
        <div ref={conversationRef} className="planning-thread" role="log" aria-label="Planning conversation">
          {conversation.map(turn => (
            <div className={`planning-message planning-message-${turn.role}`} key={turn.id}>
              <span className="sr-only">{turn.role === "user" ? "You" : "EventPilot"}</span>
              <p>{turn.text}</p>
            </div>
          ))}
        </div>
      )}

      {busy || (!current && draft) ? (
        <div className="planning-progress">
          <div>
            <span>{busy ? latest?.message ?? "Preparing the plan…" : "Brief details"}</span>
            <span>{busy ? `${readyStepCount}/${liveSteps.length}` : `${capturedCount}/4`}</span>
          </div>
          <progress value={liveProgressPct} max={100} aria-label={busy ? "Plan generation progress" : "Event brief progress"}/>
        </div>
      ) : statusText[assistantState] && !assistantError && (!pendingConfirmation || (budgetReview && (isListening || isBusyState))) && (
        <p className="planning-status" role="status">{statusText[assistantState]}</p>
      )}

      {!pendingConfirmation && guardrailSummary && guardrailChecks.length > 0 && (
        <div className="planning-checks" data-status={guardrailSummary.status} role="region" aria-label="Change checks">
          <details key={guardrailSummary.id} open={guardrailSummary.status !== "passed"}>
            <summary>
              {guardrailSummary.status === "passed" ? <ShieldCheck size={15}/> : <AlertTriangle size={15}/>}
              <span>{guardrailSummary.status === "passed" ? "View checks" : guardrailSummary.status === "blocked" ? "Change blocked" : "Review warning"}</span>
              <ChevronDown size={14} aria-hidden="true"/>
            </summary>
            <ul className="planning-check-list" aria-label="Check details">
              {guardrailChecks.filter(check => guardrailSummary.status === "passed" || check.status !== "passed").map(check => (
                <li key={check.id}><strong>{check.label}</strong><p>{check.detail}</p></li>
              ))}
            </ul>
          </details>
          {guardrailSummary.status !== "passed" && (
            <button className="icon-button" type="button" aria-label="Dismiss change checks" onClick={dismissGuardrailChecks}><X size={15}/></button>
          )}
        </div>
      )}

      {showHeroClarification && (
        <div className="planning-choices" role="group" aria-label="Quick clarification choices">
          {clarification.choices.map(choice => (
            <button className="quick-pick-pill" key={choice} type="button" onClick={() => {clearClarification(); void sendAssistantText(choice);}}>
              {choice}
            </button>
          ))}
        </div>
      )}

      {budgetReview && (
        <section className="budget-review-card" aria-label="Budget limit">
          <div className="budget-review-label"><Wallet size={17}/> <strong>Choose a budget limit</strong></div>
          <div className="budget-review-actions">
            <button type="button" className="quick-pick-pill" onClick={() => void resolvePending("cancel")}>
              Keep {money(budgetReview.currentBudget, reviewCurrency)}
            </button>
            <button type="button" className="quick-pick-pill" onClick={() => void sendAssistantText(String(budgetReview.proposedBudget / 100))}>
              Use {money(budgetReview.proposedBudget, reviewCurrency)}
            </button>
          </div>
          <small>Say or enter a different total below.</small>
        </section>
      )}

      {assistantError && <p className="voice-error" role="alert">{assistantError}</p>}

      <form className="planning-composer" onSubmit={submitCommand}>
        <input
          aria-label="Voice command"
          value={typed}
          maxLength={1000}
          onChange={event => setTyped(event.target.value)}
          placeholder={budgetReview ? `Enter a total in ${reviewCurrency}…` : current ? "Ask about this plan…" : "Describe your event…"}
        />
        <button
          type="button"
          className="planning-icon"
          data-recording={isListening || undefined}
          aria-label={isListening ? "Turn microphone off" : micButtonLabel}
          title={isListening ? "Stop and send recording" : micButtonLabel}
          onClick={toggleFloatingVoice}
          disabled={recording.status === "transcribing" || busy}
        >
          {isListening ? <Square size={17}/> : <Mic size={19}/>}
        </button>
        <button className="planning-icon planning-send" aria-label="Send command" type="submit" disabled={!typed.trim()}>
          <ArrowRight size={19}/>
        </button>
      </form>
      <div className="planning-actions">
        {undoStack.length > 0 && <button type="button" className="planning-action" aria-label="Undo last change" onClick={() => void undoLast()}><RotateCcw size={14}/> Undo</button>}
        {(isBusyState || isListening || assistantState === "speaking") && (
          <button type="button" className="planning-action" aria-label="Stop assistant" onClick={cancelActiveWork}><Square size={13}/> Stop</button>
        )}
        <details className="planning-options">
          <summary><Settings2 size={14}/> Options <ChevronDown size={13}/></summary>
          <div className="planning-options-content">
            <button type="button" className="planning-action" aria-pressed={muted} onClick={() => setMuted(!muted)}>
              {muted ? <VolumeX size={15}/> : <Volume2 size={15}/>}
              {muted ? "Unmute spoken replies" : "Mute spoken replies"}
            </button>
            {current && <button type="button" className="planning-action" aria-pressed={autoNavigate} onClick={() => setAutoNavigate(!autoNavigate)}>
              <Compass size={15}/> Switch to updated sections
            </button>}
          </div>
        </details>
      </div>
    </section>
  );

  return (
    <div className="voice-app">
      <a className="skip-link no-print" href="#main-content">Skip to main content</a>
      <header className="voice-top no-print">
        <button className="voice-brand" onClick={() => navigate("new")} disabled={busy}>
          <span><AudioLines size={22}/></span> EventPilot<span className="brand-ai">AI</span>
        </button>
        <nav aria-label="Workspace">
          <button className="voice-nav" aria-current={screen === "events" && !current ? "page" : undefined} onClick={() => navigate("events")} disabled={busy}>
            <FolderOpen size={17}/> <span>Saved events{events.length ? ` (${events.length})` : ""}</span>
          </button>
          <button className="voice-nav voice-nav-bright" aria-label="New plan" onClick={() => navigate("new")} disabled={busy}>
            <Plus size={17}/> <span>New plan</span>
          </button>
          {user ? (
            <button
              className="voice-nav nav-hide-sm"
              aria-label={`Sign out (${user.username})`}
              onClick={() => void logout()}
              disabled={busy || authBusy}
              title={`Signed in as @${user.username} — click to sign out`}
            >
              <LogOut size={16}/> <span>@{user.username}</span>
            </button>
          ) : (
            <button
              className="voice-nav nav-hide-sm"
              aria-label="Sign in"
              aria-expanded={authOpen}
              onClick={() => {setAuthError(""); setAuthMode("login"); setAuthOpen(v => !v);}}
              disabled={busy}
            >
              <LogIn size={16}/> <span>Sign in</span>
            </button>
          )}
        </nav>
      </header>

      <main id="main-content" className="voice-page">
        {authOpen && !user && (
          <section className="card panel auth-card no-print" aria-label="Account sign in">
            <div className="panel-heading">
              <div>
                <h2>{authMode === "login" ? "Sign in to your workspace" : "Create your account"}</h2>
                <p className="muted">Save events under your own private username &amp; password.</p>
              </div>
              <div className="update-tools">
                <button
                  type="button"
                  className={`vf-pill-btn ${authMode === "login" ? "active" : ""}`}
                  onClick={() => {setAuthMode("login"); setAuthError("");}}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  className={`vf-pill-btn ${authMode === "register" ? "active" : ""}`}
                  onClick={() => {setAuthMode("register"); setAuthError("");}}
                >
                  Create account
                </button>
                <button type="button" className="icon-button" aria-label="Close sign in" onClick={() => setAuthOpen(false)}>
                  <X size={16}/>
                </button>
              </div>
            </div>
            <form className="auth-form" onSubmit={submitAuth}>
              <label>
                <span><User size={13}/> Username</span>
                <input
                  aria-label="Username"
                  autoComplete="username"
                  required
                  minLength={3}
                  maxLength={32}
                  value={authUsername}
                  onChange={e => setAuthUsername(e.target.value)}
                  placeholder="e.g. abhi_dev"
                />
              </label>
              <label>
                <span>Password</span>
                <input
                  aria-label="Password"
                  type="password"
                  autoComplete={authMode === "login" ? "current-password" : "new-password"}
                  required
                  minLength={6}
                  maxLength={100}
                  value={authPassword}
                  onChange={e => setAuthPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                />
              </label>
              <button type="submit" className="button primary" disabled={authBusy}>
                {authBusy ? "Please wait…" : authMode === "login" ? "Sign in" : "Create account"}
              </button>
            </form>
            {authError && <p className="voice-error" role="alert">{authError}</p>}
          </section>
        )}
        {store.error && (
          <div className="notice error no-print" role="alert">
            {store.error} <button className="text-button" onClick={store.retry}>Retry</button>
          </div>
        )}
        {notice && <div className="notice error no-print" role="alert">{notice}</div>}

        {!current && (screen === "new" || busy || !!pendingConfirmation) && voicePanel}

        {busy && (
          <details className="planning-disclosure no-print">
            <summary>Live draft and agent activity <ChevronDown size={15}/></summary>
            {partialDraft?.overview && <p className="partial-overview">{partialDraft.overview}</p>}
            <div className="partial-grid">
              {partialDraft?.budget && (
                <div className="partial-card"><h3>Budget</h3>
                  <ul className="bullets">{partialDraft.budget.categories.slice(0, 6).map(category => (
                    <li key={category.id}>{category.name} · {money(category.total, partialDraft.requirements?.currency ?? "INR")}</li>
                  ))}</ul>
                </div>
              )}
              {partialDraft?.schedule && (
                <div className="partial-card"><h3>Schedule</h3>
                  <ul className="bullets">{partialDraft.schedule.items.slice(0, 6).map(item => <li key={item.id}>{item.start.slice(11)}–{item.end.slice(11)} · {item.title}</li>)}</ul>
                </div>
              )}
              {partialDraft?.checklist && (
                <div className="partial-card"><h3>Checklist</h3>
                  <ul className="bullets">{partialDraft.checklist.items.slice(0, 6).map(item => <li key={item.id}>{item.title}</li>)}</ul>
                </div>
              )}
            </div>
            <AgentPanel activity={activity} busy={busy} cancel={cancelActiveWork}/>
          </details>
        )}

        {proposal && current && (
          <section className="card panel voice-followup no-print">
            <h2>Review proposed changes</h2>
            <PlanDiff before={current.plan} after={proposal.plan}/>
            <div className="actions">
              <button className="button primary" onClick={acceptProposal}>Accept changes</button>
              <button className="button outline" onClick={() => void resolvePending("cancel")}>Cancel</button>
            </div>
          </section>
        )}

        {current ? (
          <div className="voice-followup" inert={busy || !!proposal}>
            <Dashboard
              key={current.id}
              event={current}
              busy={busy || !!proposal}
              tab={tab}
              setTab={setTab}
              activity={busy ? [] : (activity.length ? activity : current.activity)}
              update={event => {
                const editionChanged = event.plan.version > current.plan.version;
                save(editionChanged && activity.length ? {...event, activity} : event);
              }}
              remove={() => {remove(current.id); navigate("events");}}
              replan={async request => {
                const parsed = ReplanRequest.safeParse(request);
                if (!parsed.success) return undefined;
                const result = await runMultiAgentPlan(parsed.data);
                return result.plan;
              }}
              cancel={cancelActiveWork}
            />
          </div>
        ) : screen === "events" ? (
          <section className="saved-section no-print">
            <div className="voice-section-heading">
              <h2>Saved events</h2>
              <span>{events.length} {events.length === 1 ? "plan" : "plans"}</span>
            </div>
            {events.length ? (
              <div className="voice-saved">
                {events.map(event => (
                  <button className="card saved" key={event.id} onClick={() => open(event)}>
                    <span className="tile"><CalendarDays size={18}/></span>
                    <span>
                      <strong>{event.name}</strong>
                      <small>{dateLabel(event.plan.requirements.date)} · {event.plan.requirements.guests} guests</small>
                    </span>
                    <ChevronRight size={17}/>
                  </button>
                ))}
              </div>
            ) : (
              <div className="card empty">
                <FolderOpen size={24}/>
                <p>{ready ? "No saved plans yet." : "Opening workspace…"}</p>
                <button className="button primary" onClick={() => navigate("new")}>Start a plan</button>
              </div>
            )}
          </section>
        ) : (
          <>
            {draft && !busy && (
              <section ref={intakePanelRef} className="planning-brief no-print" aria-label="Interactive plan details" inert={busy}>
                <dl className="brief-tracking-cards" aria-label="Captured details">
                  {fields.map(({label, value, icon: Icon}) => (
                    <div key={label}>
                      <dt><Icon size={14}/> {label}</dt>
                      <dd>{value || "Missing"}{value && <Check size={13} aria-hidden="true"/>}</dd>
                    </div>
                  ))}
                </dl>
                {(nextField >= 0 || draftReady) && (
                  <div className="planning-next" aria-label="Quick-pick answer">
                    <h2>{nextField >= 0
                      ? ["What kind of event?", "When is the event?", "How many guests?", "What’s the budget?"][nextField]
                      : "Your brief is ready"}</h2>
                    <div className="quick-pick-row">
                      {nextField === 0 && (
                        <>
                          {(["Birthday", "Hackathon", "Wedding", "Corporate event", "Conference"] as const).map(typeOpt => (
                            <button
                              key={typeOpt}
                              type="button"
                              className="quick-pick-pill"
                              onClick={() => setDraft({...draft, type: typeOpt})}
                            >
                              {typeOpt}
                            </button>
                          ))}
                          <div className="quick-pick-inline">
                            <select
                              id="quick-pick-input"
                              aria-label="Quick answer occasion"
                              value={draft.type ?? ""}
                              onChange={e => setDraft({...draft, type: (e.target.value || undefined) as Requirements["type"]})}
                            >
                              <option value="">Choose type…</option>
                              {eventTypes.map(t => <option key={t} value={t}>{t}</option>)}
                            </select>
                          </div>
                        </>
                      )}
                      {nextField === 1 && (
                        <>
                          <button type="button" className="quick-pick-pill" onClick={() => setDraft({...draft, date: offsetLocalDate(1)})}>
                            Tomorrow
                          </button>
                          <button type="button" className="quick-pick-pill" onClick={() => setDraft({...draft, date: nextWeekendDate()})}>
                            Next weekend
                          </button>
                          <button type="button" className="quick-pick-pill" onClick={() => setDraft({...draft, date: offsetLocalDate(7)})}>
                            Next week
                          </button>
                          <div className="quick-pick-inline">
                            <input
                              id="quick-pick-input"
                              type="date"
                              aria-label="Quick answer date"
                              min={localDate()}
                              value={draft.date ?? ""}
                              onChange={e => setDraft({...draft, date: e.target.value || undefined})}
                            />
                          </div>
                        </>
                      )}
                      {nextField === 2 && (
                        <>
                          {[10, 25, 50, 100, 200].map(g => (
                            <button key={g} type="button" className="quick-pick-pill" onClick={() => setDraft({...draft, guests: g})}>
                              {g} guests
                            </button>
                          ))}
                          <div className="quick-pick-inline">
                            <input
                              id="quick-pick-input"
                              type="number"
                              aria-label="Quick answer guests"
                              min={1}
                              max={100000}
                              placeholder="Or type guest count…"
                              value={draft.guests ?? ""}
                              onChange={e => {
                                const n = Number(e.target.value);
                                setDraft({...draft, guests: Number.isFinite(n) && n >= 1 ? Math.round(n) : undefined});
                              }}
                            />
                          </div>
                        </>
                      )}
                      {nextField === 3 && (
                        <>
                          <div className="quick-pick-inline">
                            <input
                              id="quick-pick-input"
                              inputMode="decimal"
                              aria-label="Quick answer budget"
                              placeholder={`Or enter (${draft.currency ?? "INR"})…`}
                              value={draft.budget ? String(draft.budget / 100) : ""}
                              onChange={e => {
                                const minor = toMinor(e.target.value);
                                setDraft({...draft, budget: Number.isFinite(minor) && minor > 0 ? minor : undefined});
                              }}
                            />
                          </div>
                        </>
                      )}
                      {draftReady && (
                        <button
                          className="button primary intake-generate"
                          disabled={busy}
                          onClick={() => {
                            const parsed = validRequirements(localDate()).safeParse(draft);
                            if (parsed.success) void generateFromForm(parsed.data);
                          }}
                        >
                          <Sparkles size={16}/> Generate plan
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="planning-brief-actions">
                  <button type="button" className="planning-action" aria-expanded={showBriefFields} aria-controls="brief-fields" onClick={() => setShowBriefFields(!showBriefFields)}>
                    {showBriefFields ? "Hide brief details" : "Edit brief details"} <ChevronDown size={14}/>
                  </button>
                  <button type="button" className="planning-action" onClick={() => {setDraft(undefined); setShowBriefFields(false); clearClarification();}}>Clear brief</button>
                </div>
                <div className="draft-fields" id="brief-fields" hidden={!showBriefFields}>
                  <div className={draft.type ? "field-filled" : nextField === 0 ? "field-next" : ""}>
                    <label htmlFor="draft-type"><Sparkles size={14}/> Event</label>
                    <select
                      id="draft-type"
                      value={draft.type ?? ""}
                      onChange={e => setDraft({...draft, type: (e.target.value || undefined) as Requirements["type"]})}
                    >
                      <option value="">Choose type…</option>
                      {eventTypes.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                  <div className={draft.date ? "field-filled" : nextField === 1 ? "field-next" : ""}>
                    <label htmlFor="draft-date"><CalendarDays size={14}/> Date</label>
                    <input
                      id="draft-date"
                      type="date"
                      min={localDate()}
                      value={draft.date ?? ""}
                      onChange={e => setDraft({...draft, date: e.target.value || undefined})}
                    />
                  </div>
                  <div className={draft.guests ? "field-filled" : nextField === 2 ? "field-next" : ""}>
                    <label htmlFor="draft-guests"><Plus size={14}/> Guests</label>
                    <input
                      id="draft-guests"
                      type="number"
                      min={1}
                      max={100000}
                      placeholder="e.g. 50"
                      value={draft.guests ?? ""}
                      onChange={e => {
                        const n = Number(e.target.value);
                        setDraft({...draft, guests: Number.isFinite(n) && n >= 1 ? Math.round(n) : undefined});
                      }}
                    />
                  </div>
                  <div className={draft.budget ? "field-filled" : nextField === 3 ? "field-next" : ""}>
                    <label htmlFor="draft-budget"><CircleHelp size={14}/> Budget ({draft.currency ?? "INR"})</label>
                    <div className="draft-budget-row">
                      <select
                        aria-label="Draft currency"
                        value={draft.currency ?? "INR"}
                        onChange={e => setDraft({...draft, currency: e.target.value as Requirements["currency"]})}
                      >
                        {currencies.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                      <input
                        id="draft-budget"
                        inputMode="decimal"
                        placeholder="e.g. 50000"
                        value={draft.budget ? String(draft.budget / 100) : ""}
                        onChange={e => {
                          const minor = toMinor(e.target.value);
                          setDraft({...draft, budget: Number.isFinite(minor) && minor > 0 ? minor : undefined});
                        }}
                      />
                    </div>
                  </div>
                </div>
              </section>
            )}

            <details className="manual-plan no-print" hidden={busy}>
              <summary><CalendarDays size={18}/> Use the event form <ChevronDown size={16}/></summary>
              <EventForm onGenerate={generateFromForm} busy={busy}/>
            </details>
          </>
        )}
        {current && (
          <div className="workspace-command-dock">
            {!busy && planFeedback && <p className="planning-feedback" role="status">{planFeedback}</p>}
            {voicePanel}
          </div>
        )}
      </main>
      {pendingConfirmation && !budgetReview && (
        <dialog
          ref={confirmationRef}
          className="planning-dialog no-print"
          aria-labelledby="guardrail-modal-title"
          onCancel={event => {event.preventDefault(); void resolvePending("cancel");}}
        >
          <h2 id="guardrail-modal-title">Review changes</h2>
          <p className="planning-dialog-message">{pendingConfirmation.message}</p>
          {(pendingConfirmation.before || pendingConfirmation.after) && (
            <dl className="planning-impact">
              {pendingConfirmation.before && <div><dt>Before</dt><dd>{pendingConfirmation.before}</dd></div>}
              {pendingConfirmation.after && <div><dt>After</dt><dd>{pendingConfirmation.after}</dd></div>}
            </dl>
          )}
          {confirmationIssues.length > 0 && (
            <ul className="planning-check-list" aria-label="Warnings">
              {confirmationIssues.map(check => (
                <li key={check.id}><strong>{check.label}</strong><p>{check.detail}</p></li>
              ))}
            </ul>
          )}
          <div className="planning-dialog-actions">
            <button type="button" className="button outline" autoFocus onClick={() => void resolvePending("cancel")}>Cancel</button>
            <button type="button" className="button primary" onClick={() => void resolvePending("confirm")}>Confirm changes</button>
          </div>
        </dialog>
      )}
    </div>
  );
}
