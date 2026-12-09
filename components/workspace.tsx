"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  AudioLines,
  CalendarDays,
  Check,
  CheckCircle2,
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
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  User,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AgentPanel } from "./agents/activity";
import { Mascot } from "./agents/mascot";
import { agentGreeting, agentIds, personas, type AgentId } from "./agents/personas";
import { useAssistant } from "./assistant/assistant-provider";
import { Dashboard, PlanDiff } from "./dashboard/dashboard";
import { LandingShowcase } from "./landing-showcase";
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

const opening = personas.mastermind.introduction;
const starters = [
  {
    label: "Plan a birthday",
    description: "100 guests tomorrow · ₹50,000 budget split, schedule & checklist.",
    prompt: "Plan a birthday tomorrow for 100 guests with a budget of 50000 rupees",
  },
  {
    label: "Plan a hackathon",
    description: "150 participants next week · judging slots, Wi-Fi & catering.",
    prompt: "Plan a hackathon next week for 150 guests with a budget of 65000 rupees",
  },
  {
    label: "Show my events",
    description: "Browse saved plans or ask to update an existing event.",
    prompt: "",
  },
] as const;

const quickUpdates = [
  {label: "Guests +25%", prompt: "What if we increase guest count by 25%?"},
  {label: "Food +₹5,000", prompt: "Increase food budget by 5000 from decoration"},
  {label: "Remaining tasks", prompt: "Show me the remaining tasks"},
  {label: "Check conflicts", prompt: "Check everything for schedule conflicts and budget health"},
  {label: "Vendor cancellation", prompt: "What if our catering vendor cancels at the last minute? Propose a replacement plan without inventing confirmed bookings."},
  {label: "Rain contingency", prompt: "What if heavy rain disrupts the event? Prepare a safe fallback plan and identify costs and schedule changes."},
] as const;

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
  const [speaker, setSpeaker] = useState<AgentId>("mastermind");
  const [crewReply, setCrewReply] = useState<string>(opening);
  const [typed, setTyped] = useState("");
  const [clarificationInput, setClarificationInput] = useState("");
  const [expandedSummaryId, setExpandedSummaryId] = useState<string | null>(null);
  const [collapsedSummaryId, setCollapsedSummaryId] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authUsername, setAuthUsername] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const commandInput = useRef<HTMLInputElement>(null);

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
    select(event?.id);
    setDraft(undefined);
    setProposal(undefined);
    setNotice("");
    setActivity([]);
    dismissGuardrailChecks();
    clearClarification();
    setTab("Overview");
    if (event) {
      setCrewReply(`Opened ${event.name}. Speak or type any update to budget, schedule, guests, or tasks.`);
    }
  }

  function navigate(next: "new" | "events") {
    if (busy) return;
    open();
    setScreen(next);
    setCrewReply(
      next === "new"
        ? opening
        : events.length
          ? "Choose a saved plan below, or tell me which event to open."
          : "You do not have saved events yet. Speak or fill the form to start one.",
    );
  }

  async function generateFromForm(requirements: Requirements) {
    if (busy) return;
    setSpeaker("mastermind");
    setCrewReply("Mastermind is briefing the crew. Watch each step build live below.");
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
    setSpeaker("auditor");
    setCrewReply(
      result.plan.status === "approved"
        ? "Plan approved! Speak or type anytime if details change (guests, budget, schedule, or tasks)."
        : "Plan created with review notes. Check Risks & audit or update it by voice.",
    );
  }

  function acceptProposal() {
    if (!current || current.id !== proposal?.id) return;
    save({...replacePlan(current, proposal.plan), activity: proposal.activity});
    setProposal(undefined);
    setTab("Overview");
    setSpeaker("auditor");
    setCrewReply("Proposal applied and saved.");
  }

  function submitCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped("");
    void sendAssistantText(text);
  }

  const latest = activity.at(-1);
  const featuredAgent = busy ? latest?.agent ?? "mastermind" : speaker;
  const handoffLine = busy && latest ? agentGreeting(latest) : "";
  const latestAssistantTurn = conversation.findLast(item => item.role === "assistant");

  const displayReply =
    busy && latest
      ? [handoffLine, latest.message].filter(Boolean).join(" ")
      : assistantState !== "idle" && latestAssistantTurn?.text
        ? latestAssistantTurn.text
        : latestAssistantTurn?.text ?? crewReply;

  const isListening = recording.status === "recording" || recording.status === "opening";
  const isBusyState =
    busy ||
    assistantState === "transcribing" ||
    assistantState === "processing" ||
    assistantState === "executing";

  const statusText: Record<typeof assistantState, string> = {
    idle: busy ? "Agents working" : "Ready · Alt+V",
    opening: "Opening microphone…",
    listening: "Listening (auto-sends on pause)",
    transcribing: "Transcribing with Whisper…",
    processing: "Understanding request…",
    executing: "Applying changes…",
    speaking: "Speaking reply",
    "awaiting-confirmation": "Awaiting confirmation",
    error: "Action needed",
  };

  const heroClassPhase = busy
    ? "planning"
    : isListening
      ? "listening"
      : assistantState === "speaking"
        ? "speaking"
        : isBusyState
          ? "planning"
          : "idle";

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
  const compactWorkspace = !!current || !!draft || isBusyState;
  const visibleConversation = conversation.slice(-6);
  const pipelineStages = agentIds.map(id => {
    const latestAct = activity.findLast(item => item.agent === id);
    const status = latestAct?.status ?? (id === "mastermind" && busy ? "working" : "waiting");
    const active = busy && (latest?.agent ?? "mastermind") === id;
    const done = status === "completed";
    const revising = status === "revising" || status === "rejected";
    return {
      id,
      name: personas[id].name,
      role: id === "mastermind" ? "Strategy" : id === "workhorse" ? "Plan & split" : "Audit",
      status,
      active,
      done,
      revising,
    };
  });

  const livePanelRef = useRef<HTMLElement>(null);
  const intakePanelRef = useRef<HTMLElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const thread = conversationRef.current;
    if (!thread) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    thread.scrollTo({top: thread.scrollHeight, behavior: reduced ? "auto" : "smooth"});
  }, [conversation, busy, isBusyState, assistantState]);
  useEffect(() => {
    const target = busy ? livePanelRef.current : intakeVisible ? intakePanelRef.current : null;
    if (!target || target.getBoundingClientRect().top < window.innerHeight * .65) return;
    target.scrollIntoView({block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});
  }, [busy, intakeVisible]);
  const needsDetails = !busy && !current && !!draft && nextField >= 0;
  const capturedCount = fields.filter(field => !!field.value).length;
  const liveSections = ["budget", "schedule", "checklist"] as const;
  const liveSteps = [
    {label: "Brief", ready: !!partialDraft?.overview, active: !partialDraft?.overview},
    ...liveSections.map(section => {
      const recent = activity.findLast(item => item.section === section);
      const revising = recent?.kind === "revision" || (recent?.kind === "started" && recent.status === "revising") || recent?.kind === "issue";
      return {label: section === "checklist" ? "Tasks" : section === "budget" ? "Budget" : "Schedule", ready: !!partialDraft?.[section] && !revising, active: !!recent && (recent.kind === "started" || revising)};
    }),
    {label: "Audit", ready: partialDraft?.status === "approved", active: latest?.agent === "auditor"},
  ];
  const readyStepCount = liveSteps.filter(step => step.ready).length;
  const liveProgressPct = busy
    ? Math.max(10, Math.round((readyStepCount / liveSteps.length) * 100))
    : Math.round((capturedCount / 4) * 100);
  const draftReady = !!draft && validRequirements(localDate()).safeParse(draft).success;
  const activeDraftField =
    nextField === 0 ? "type" :
    nextField === 1 ? "date" :
    nextField === 2 ? "guests" :
    nextField === 3 ? "budget" : undefined;
  const handledByDraftPanel = intakeVisible && !!clarification?.field && clarification.field === activeDraftField;
  const showHeroClarification = !busy && !pendingConfirmation && !!clarification?.choices?.length && !handledByDraftPanel;
  const autoExpandChecks = guardrailSummary?.status === "blocked" || guardrailSummary?.status === "warning";
  const checksOpen = !!guardrailSummary && (
    expandedSummaryId === guardrailSummary.id ||
    (autoExpandChecks && collapsedSummaryId !== guardrailSummary.id)
  );
  function toggleChecksPopover() {
    if (!guardrailSummary) return;
    if (checksOpen) {
      setExpandedSummaryId(null);
      setCollapsedSummaryId(guardrailSummary.id);
    } else {
      setCollapsedSummaryId(null);
      setExpandedSummaryId(guardrailSummary.id);
    }
  }
  function submitClarification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = clarificationInput.trim();
    if (!text) return;
    setClarificationInput("");
    clearClarification();
    void sendAssistantText(text);
  }
  useEffect(() => {
    if (!pendingConfirmation) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void resolvePending("cancel");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingConfirmation, resolvePending]);

  const micButtonLabel = isListening
    ? "Stop & send"
    : current
      ? "Voice update"
      : "Start speaking";

  const voicePanel = (
    <section
          aria-label="Voice assistant"
          data-agent={featuredAgent}
          className={`voice-hero no-print ${current ? "update-bar " : screen === "events" ? "compact-voice " : ""}${compactWorkspace ? "workspace-compact " : ""}state-${heroClassPhase}${recording.speechDetected || isListening ? " speech-detected" : ""}`}
        >
          <div className="gemini-aura-bar" aria-hidden="true"/>
          <div className="voice-copy">
            <div className="update-head-row">
              <div className="voice-status-group">
                <div className="voice-status">
                  <i/> {busy ? "Agents working" : statusText[assistantState]}
                </div>
                <span key={featuredAgent} className="agent-focus-chip" data-agent={featuredAgent}>
                  <span className="agent-focus-dot" aria-hidden="true"/>
                  <strong>{personas[featuredAgent].name}</strong>
                  <small>{featuredAgent === "mastermind" ? "Strategy" : featuredAgent === "workhorse" ? "Builder" : "Auditor"}</small>
                </span>
              </div>
              <div className="update-tools">
                {current && (
                  <button
                    type="button"
                    className={`vf-pill-btn ${autoNavigate ? "active" : ""}`}
                    aria-pressed={autoNavigate}
                    onClick={() => setAutoNavigate(!autoNavigate)}
                    title="Auto-switch tab to changed section"
                  >
                    <Compass size={13}/> Auto-nav
                  </button>
                )}
                {undoStack.length > 0 && (
                  <button
                    type="button"
                    className="voice-icon-sm"
                    aria-label="Undo last change"
                    title={`Undo: ${undoStack[undoStack.length - 1].label}`}
                    onClick={() => void undoLast()}
                  >
                    <RotateCcw size={14}/> Undo
                  </button>
                )}
                <button
                  type="button"
                  className="voice-icon-sm"
                  aria-pressed={muted}
                  aria-label={muted ? "Unmute spoken replies" : "Mute spoken replies"}
                  onClick={() => setMuted(!muted)}
                >
                  {muted ? <VolumeX size={14}/> : <Volume2 size={14}/>}
                </button>
                {(isBusyState || isListening || assistantState === "speaking") && (
                  <button
                    type="button"
                    className="voice-icon-sm stop-btn"
                    aria-label="Stop assistant"
                    onClick={cancelActiveWork}
                  >
                    <Square size={12}/> Stop
                  </button>
                )}
              </div>
            </div>

            {!current && screen !== "events" ? (
              <h1>{busy ? <>Building your <em>plan.</em></> : draft ? <>Your event <em>brief.</em></> : <>Let’s plan <em>together.</em></>}</h1>
            ) : current ? (
              <h2 className="update-title">Voice &amp; AI Updates</h2>
            ) : (
              <h2>Saved workspace</h2>
            )}

            <p className="voice-reply" aria-live="polite">{displayReply}</p>

            {conversation.length > 0 && <div ref={conversationRef} className="conversation-thread" role="log" aria-label="Planning conversation" aria-live="polite">
              {visibleConversation.map((turn, idx) => (
                <div
                  className={`conversation-message conversation-${turn.role}`}
                  data-latest={idx === visibleConversation.length - 1 ? "true" : undefined}
                  key={turn.id}
                >
                  <small>{turn.role === "user" ? "You" : <><Sparkles size={10}/> EventPilot</>}</small>
                  <p>{turn.text}</p>
                </div>
              ))}
              {isBusyState && (
                <div className="conversation-thinking">
                  <i/> {busy ? "Planning crew is streaming updates" : statusText[assistantState]}
                  <span className="gemini-dots" aria-hidden="true"><span/><span/><span/></span>
                </div>
              )}
            </div>}

            {isListening && (
              <div className="hero-waveform-row" aria-hidden="true">
                <div className="hero-waveform">
                  {recording.levels.map((level, idx) => (
                    <span
                      key={idx}
                      style={{
                        transform: `scaleY(${recording.status === "recording" ? Math.max(0.18, Math.min(1, 0.18 + level * 0.95)) : 0.18})`,
                        opacity: recording.status === "recording" ? 0.55 + level * 0.45 : 0.4,
                      }}
                    />
                  ))}
                </div>
                <small className="vad-caption">
                  {recording.speechDetected ? "Speaking — auto-sends on pause" : "Speak in English, Hindi, Hinglish…"}
                </small>
              </div>
            )}

            {(busy || (!current && draft)) && (
              <div className="live-plan-strip" aria-label={busy ? "Live planning progress" : "Event requirements progress"}>
                <div className="live-plan-heading">
                  <span className={`live-indicator ${busy ? "is-running" : ""}`} aria-hidden="true"/>
                  <strong>{busy ? "3-Agent Pipeline Progress" : needsDetails ? `Waiting for ${fields[nextField].label.toLowerCase()}` : "Ready to generate"}</strong>
                  <small>{busy ? `${readyStepCount} of 5 sections ready` : `${capturedCount} of 4 details captured`}</small>
                </div>
                {busy && (
                  <div className="pipeline-ribbon" aria-label="3-Agent Pipeline Progress">
                    {pipelineStages.map((stage, idx) => (
                      <div key={stage.id} style={{display: "contents"}}>
                        {idx > 0 && (
                          <span
                            className="pipeline-connector"
                            data-active={stage.active ? "true" : undefined}
                            data-done={pipelineStages[idx - 1].done ? "true" : undefined}
                            aria-hidden="true"
                          />
                        )}
                        <div
                          className="pipeline-node"
                          data-agent={stage.id}
                          data-active={stage.active ? "true" : undefined}
                          data-done={stage.done ? "true" : undefined}
                          data-revising={stage.revising ? "true" : undefined}
                        >
                          <span className="pipeline-node-dot" aria-hidden="true"/>
                          <span className="pipeline-node-copy">
                            <strong>{stage.name}</strong>
                            <small>{stage.status}</small>
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div
                  className="pipeline-progress-track"
                  role="progressbar"
                  aria-label={busy ? "Plan generation progress" : "Event brief progress"}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={liveProgressPct}
                >
                  <div className="pipeline-progress-fill" style={{width: `${liveProgressPct}%`}}/>
                </div>
                <ol className="live-plan-track">
                  {(busy ? liveSteps : fields.map((field, i) => ({label: field.label, ready: !!field.value, active: i === nextField}))).map(step => (
                    <li key={step.label} data-state={step.ready ? "done" : step.active ? "active" : "waiting"}>
                      <span className="live-plan-rail"><i/></span><span>{step.ready && <Check size={11}/>} {step.label}</span>
                    </li>
                  ))}
                </ol>
                {needsDetails && <div className="live-plan-next"><span>Tap a quick option or type below to continue.</span><button type="button" onClick={() => {const target = document.getElementById("quick-pick-input") ?? document.getElementById(`draft-${fields[nextField].label.toLowerCase()}`); target?.scrollIntoView({block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"}); target?.focus({preventScroll: true});}}>Fill {fields[nextField].label.toLowerCase()} <ArrowRight size={13}/></button></div>}
              </div>
            )}

            {!busy && !needsDetails && latestAssistantTurn?.tools && latestAssistantTurn.tools.length > 0 && (
              <div className="inline-tools">
                {latestAssistantTurn.tools.map(tool => (
                  <span key={tool.id} className={`inline-tool-pill tool-${tool.status}`}>
                    <strong>{tool.purpose}</strong>
                    {tool.after ? <small> · {tool.before ? `${tool.before} → ` : ""}{tool.after}</small> : null}
                  </span>
                ))}
              </div>
            )}

            {!pendingConfirmation && guardrailSummary && guardrailChecks.length > 0 && (
              <div className="guardrail-verification-wrap">
                <div className="guardrail-strip" role="region" aria-label="Guardrail verification checks">
                  <button
                    type="button"
                    className={`guardrail-summary-pill status-${guardrailSummary.status}`}
                    aria-expanded={checksOpen}
                    onClick={toggleChecksPopover}
                  >
                    {guardrailSummary.status === "blocked" ? (
                      <ShieldAlert size={14}/>
                    ) : guardrailSummary.status === "warning" ? (
                      <AlertTriangle size={14}/>
                    ) : (
                      <ShieldCheck size={14}/>
                    )}
                    <span>
                      {guardrailSummary.status === "blocked"
                        ? `${guardrailChecks.filter(c => c.status === "blocked").length} guardrail blocked`
                        : guardrailSummary.status === "warning"
                          ? `${guardrailChecks.filter(c => c.status === "warning").length} guardrail warning`
                          : `${guardrailChecks.length} guardrail${guardrailChecks.length === 1 ? "" : "s"} passed`}
                    </span>
                    <ChevronDown size={13} style={{transform: checksOpen ? "rotate(180deg)" : undefined}}/>
                  </button>
                  {guardrailChecks.slice(0, 3).map(check => (
                    <button
                      key={check.id}
                      type="button"
                      className={`guardrail-summary-pill status-${check.status}`}
                      onClick={toggleChecksPopover}
                      title={check.detail}
                    >
                      {check.status === "passed" ? <CheckCircle2 size={12}/> : check.status === "warning" ? <AlertTriangle size={12}/> : <ShieldAlert size={12}/>}
                      <span>{check.label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    className="voice-icon-sm"
                    aria-label="Dismiss guardrail checks"
                    onClick={dismissGuardrailChecks}
                  >
                    <X size={12}/>
                  </button>
                </div>

                {checksOpen && (
                  <div className="guardrail-popover-card" role="region" aria-label="Guardrail verification details">
                    <div className="quick-pick-head">
                      <strong>
                        {guardrailSummary.status === "blocked" ? <ShieldAlert size={14}/> : guardrailSummary.status === "warning" ? <AlertTriangle size={14}/> : <ShieldCheck size={14}/>}
                        {guardrailSummary.purpose}
                      </strong>
                      <button
                        type="button"
                        className="voice-icon-sm"
                        aria-label="Collapse verification details"
                        onClick={toggleChecksPopover}
                      >
                        <X size={12}/> Hide
                      </button>
                    </div>
                    {(guardrailSummary.before || guardrailSummary.after) && (
                      <div className="guardrail-impact-grid">
                        <div className="guardrail-impact-box">
                          <small>Before</small>
                          <strong>{guardrailSummary.before ?? "—"}</strong>
                        </div>
                        <div className="guardrail-impact-box is-after">
                          <small>After</small>
                          <strong>{guardrailSummary.after ?? "—"}</strong>
                        </div>
                      </div>
                    )}
                    <ul className="guardrail-check-list">
                      {guardrailChecks.map(check => (
                        <li key={check.id} className="guardrail-check-item" data-status={check.status}>
                          {check.status === "passed" ? <CheckCircle2 size={15}/> : check.status === "warning" ? <AlertTriangle size={15}/> : <ShieldAlert size={15}/>}
                          <div>
                            <strong>{check.label}</strong>
                            <p>{check.detail}</p>
                          </div>
                          <span className={`guardrail-badge ${check.status}`}>{check.status}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {showHeroClarification && (
              <div className="quick-pick-card in-hero" aria-label="Quick clarification choices">
                <div className="quick-pick-head">
                  <strong>
                    <Sparkles size={14}/>
                    {clarification.field ? `Quick pick · ${clarification.field}` : "Choose an option"}
                  </strong>
                  <small>1 tap or type below</small>
                </div>
                <div className="quick-pick-row">
                  {clarification.choices.map(choice => (
                    <button
                      key={choice}
                      type="button"
                      className="quick-pick-pill"
                      onClick={() => {
                        clearClarification();
                        void sendAssistantText(choice);
                      }}
                    >
                      {choice}
                    </button>
                  ))}
                  <form className="quick-pick-inline" onSubmit={submitClarification}>
                    <input
                      aria-label="Quick clarification answer"
                      value={clarificationInput}
                      maxLength={300}
                      onChange={e => setClarificationInput(e.target.value)}
                      placeholder="Or type your answer…"
                    />
                    <button type="submit" className="voice-icon-sm" aria-label="Submit quick answer">
                      <ArrowRight size={13}/>
                    </button>
                  </form>
                </div>
              </div>
            )}

            {proposal && !pendingConfirmation && (
              <div className="inline-confirm-bar">
                <button type="button" className="button primary" onClick={() => void resolvePending("confirm")}>
                  <Check size={14}/> Confirm changes
                </button>
                <button type="button" className="button outline" onClick={() => void resolvePending("cancel")}>
                  <X size={14}/> Cancel
                </button>
              </div>
            )}

            {assistantError && <p className="voice-error" role="alert">{assistantError}</p>}

            <div className="voice-controls-row">
              <button
                type="button"
                className={`talk-button${isListening ? " recording-active" : ""}`}
                aria-label={isListening ? "Turn microphone off" : micButtonLabel}
                onClick={toggleFloatingVoice}
                disabled={recording.status === "transcribing" || busy}
              >
                {isListening ? <Square size={16}/> : <Mic size={18}/>} {micButtonLabel}
              </button>

              <form className="voice-input inline-input" onSubmit={submitCommand}>
                <input
                  ref={commandInput}
                  aria-label="Voice command"
                  value={typed}
                  maxLength={1000}
                  onChange={e => setTyped(e.target.value)}
                  placeholder={
                    current
                      ? "Type a plan update…"
                      : "Type your event brief…"
                  }
                />
                <button className="voice-icon" aria-label="Send command" type="submit">
                  <ArrowRight size={18}/>
                </button>
              </form>

              {!current && (
                <button
                  type="button"
                  className="voice-icon"
                  aria-label="Show voice commands"
                  aria-expanded={help}
                  onClick={() => setHelp(!help)}
                >
                  <CircleHelp size={20}/>
                </button>
              )}
            </div>

            {current && (
              <div className="update-chips" aria-label="Quick voice updates">
                {quickUpdates.map(item => (
                  <button
                    key={item.label}
                    type="button"
                    className="update-chip"
                    onClick={() => void sendAssistantText(item.prompt)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {!compactWorkspace && !current && (
            <div className="orb-wrap mascot-stage" aria-hidden="true">
              <div className="orb-grid"/><div className="orb-ring ring-outer"/><div className="orb-ring ring-inner"/>
              <div className="orb-dot dot-a"/><div className="orb-dot dot-b"/>
              <div className="mascot-entry" key={featuredAgent}>
                <Mascot agent={featuredAgent} size="hero" priority={true}/>
              </div>
              <div className="mascot-audio"><div className="voice-bars">{[1, 2, 3, 4, 5].map(bar => <span key={bar}/>)}</div></div>
            </div>
          )}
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
          <Link className="voice-nav nav-hide-sm" href="/example" aria-label="Live example">
            <Sparkles size={16}/> <span>Live example</span>
          </Link>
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

        {(!current || busy || !!proposal || !!pendingConfirmation) && voicePanel}

        {help && !current && (
          <section className="card panel voice-followup no-print">
            <h2>Example commands (English, Hindi, Hinglish)</h2>
            <ul className="voice-help">
              <li>“Plan a birthday tomorrow for 100 guests with 50,000 rupees budget”</li>
              <li>“Food ka budget 5000 badhao aur decoration ka kam karo”</li>
              <li>“Change guest count to 150 and add vegetarian catering”</li>
              <li>“Add expense catering deposit for 15000”</li>
              <li>“Complete task confirm menu” or “Undo last change”</li>
            </ul>
          </section>
        )}

        {busy && (
          <section ref={livePanelRef} className="card panel voice-followup partial-preview no-print" aria-label="Live plan workspace">
            <div className="panel-heading">
              <div>
                <h2>{partialDraft?.requirements ? `${partialDraft.requirements.name || partialDraft.requirements.type} — Building live` : "Building your event plan step by step"}</h2>
                <p className="muted">Mastermind delegates, Workhorse builds, and Devil’s Advocate audits in real time.</p>
              </div>
              <span className="status working">Live build</span>
            </div>
            <ol className="build-steps">
              <li className={partialDraft?.overview ? "step-done" : "step-active"}>
                <strong>1. Mastermind</strong>
                <small>{partialDraft?.overview ? "Brief & tasks ready" : "Assessing & delegating…"}</small>
              </li>
              <li className={partialDraft?.budget ? "step-done" : partialDraft?.overview ? "step-active" : ""}>
                <strong>2. Budget split</strong>
                <small>{partialDraft?.budget ? `${partialDraft.budget.categories.length} categories` : "Allocating costs…"}</small>
              </li>
              <li className={partialDraft?.schedule ? "step-done" : partialDraft?.overview ? "step-active" : ""}>
                <strong>3. Schedule</strong>
                <small>{partialDraft?.schedule ? `${partialDraft.schedule.items.length} activities` : "Sequencing day-of…"}</small>
              </li>
              <li className={partialDraft?.checklist ? "step-done" : partialDraft?.schedule ? "step-active" : ""}>
                <strong>4. Checklist</strong>
                <small>{partialDraft?.checklist ? `${partialDraft.checklist.items.length} tasks` : "Linking prerequisites…"}</small>
              </li>
              <li className={partialDraft?.audit ? (partialDraft.audit.approved ? "step-done" : "step-revising") : partialDraft?.checklist ? "step-active" : ""}>
                <strong>5. Devil’s Advocate</strong>
                <small>{partialDraft?.audit ? (partialDraft.audit.approved ? "Approved!" : `${(partialDraft.validationIssues?.length ?? 0) + partialDraft.audit.issues.length} finding(s) to review`) : "Waiting to audit…"}</small>
              </li>
            </ol>
            {partialDraft?.requirements && (
              <div className="stats partial-stats">
                <div className="card stat"><span>Event</span><strong>{partialDraft.requirements.type}</strong><small>{partialDraft.requirements.date}</small></div>
                <div className="card stat"><span>Total budget</span><strong>{money(partialDraft.requirements.budget, partialDraft.requirements.currency)}</strong></div>
                <div className="card stat"><span>Guests</span><strong>{partialDraft.requirements.guests.toLocaleString()}</strong></div>
                <div className="card stat"><span>Tasks drafted</span><strong>{partialDraft.checklist ? partialDraft.checklist.items.length : "…"}</strong></div>
              </div>
            )}
            {partialDraft?.overview && <div className="partial-overview"><h3>Overview</h3><p>{partialDraft.overview}</p></div>}
            <div className="partial-grid">
              <div className={`partial-card ${partialDraft?.budget ? "partial-ready" : "partial-pending"} ${liveSteps[1].active ? "live-preview-active" : ""}`}>
                <h3>Budget allocation</h3>
                {partialDraft?.budget ? (
                  <ul className="bullets">
                    {partialDraft.budget.categories.map(c => (
                      <li key={c.id}>{c.name}: <strong>{money(c.total, partialDraft.requirements?.currency ?? "INR")}</strong></li>
                    ))}
                  </ul>
                ) : <p className="muted">Workhorse is calculating itemized splits…</p>}
              </div>
              <div className={`partial-card ${partialDraft?.schedule ? "partial-ready" : "partial-pending"} ${liveSteps[2].active ? "live-preview-active" : ""}`}>
                <h3>Day-of schedule</h3>
                {partialDraft?.schedule ? (
                  <ul className="bullets">
                    {partialDraft.schedule.items.slice(0, 6).map(s => (
                      <li key={s.id}><strong>{s.start.slice(11)}–{s.end.slice(11)}</strong> · {s.title}</li>
                    ))}
                  </ul>
                ) : <p className="muted">Workhorse is building timeline slots…</p>}
              </div>
              <div className={`partial-card ${partialDraft?.checklist ? "partial-ready" : "partial-pending"} ${liveSteps[3].active ? "live-preview-active" : ""}`}>
                <h3>Checklist &amp; vendors</h3>
                {partialDraft?.checklist ? (
                  <ul className="bullets">
                    {partialDraft.checklist.items.slice(0, 6).map(t => <li key={t.id}>{t.title}</li>)}
                  </ul>
                ) : <p className="muted">Waiting for schedule IDs…</p>}
              </div>
            </div>
            {partialDraft?.audit && !partialDraft.audit.approved && (partialDraft.audit.issues.length + (partialDraft.validationIssues?.length ?? 0)) > 0 && (
              <div className="notice error">
                <strong>Devil’s Advocate flagged {partialDraft.audit.issues.length + (partialDraft.validationIssues?.length ?? 0)} finding(s):</strong>
                <ul className="bullets">{[...(partialDraft.validationIssues ?? []), ...partialDraft.audit.issues].slice(0, 3).map((issue, i) => <li key={i}>{issue.explanation}</li>)}</ul>
              </div>
            )}
          </section>
        )}

        {busy && (
          <div className="voice-followup no-print">
            <AgentPanel activity={activity} busy={busy} cancel={cancelActiveWork}/>
          </div>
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
                if (editionChanged) {
                  setSpeaker("auditor");
                  setCrewReply("Your updated plan is saved.");
                }
              }}
              remove={() => {remove(current.id); navigate("events");}}
              replan={async request => {
                const parsed = ReplanRequest.safeParse(request);
                if (!parsed.success) return undefined;
                const result = await runMultiAgentPlan(parsed.data);
                if (result.plan) {
                  setSpeaker("auditor");
                  setCrewReply(result.plan.status === "approved"
                    ? "Checks passed! Review the proposal below."
                    : "Review the highlighted findings before applying changes.");
                }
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
            {!draft && !busy && (
              <section className="meet-crew no-print" aria-label="Meet the crew">
                <h2>Meet the crew</h2>
                {agentIds.map(id => (
                  <button
                    key={id}
                    data-agent={id}
                    aria-pressed={speaker === id}
                    className="crew-member"
                    onClick={() => {setSpeaker(id); setCrewReply(personas[id].introduction);}}
                  >
                    <Mascot agent={id} priority={true}/>
                    <span><strong>{personas[id].name}</strong><small>{personas[id].role}</small></span>
                  </button>
                ))}
              </section>
            )}

            {!draft && !busy && (
              <section className="voice-starters no-print" aria-label="Example voice commands">
                <div className="voice-section-heading"><h2>Try saying</h2></div>
                <div className="starter-grid">
                  {starters.map((item, index) => (
                    <button
                      className="starter"
                      key={item.label}
                      onClick={() => (item.prompt ? void sendAssistantText(item.prompt) : navigate("events"))}
                    >
                      <span className={`starter-icon starter-${index}`}>
                        {index === 0 ? <Sparkles size={19}/> : index === 1 ? <CalendarDays size={19}/> : <FolderOpen size={19}/>}
                      </span>
                      <strong>{item.label}</strong>
                      <small>{item.description}</small>
                      <ArrowRight size={16}/>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {draft && !busy && (
              <section ref={intakePanelRef} className="card panel voice-followup draft-panel no-print" aria-label="Interactive plan details" inert={busy}>
                <div className="voice-section-heading">
                  <div>
                    <h2>{nextField >= 0 ? `Next: ${fields[nextField].label}` : "Your brief is ready"}</h2>
                    <p className="muted">
                      {nextField === 0
                        ? "Which type of event are you planning?"
                        : nextField === 1
                          ? "When is your event? Pick a date in 1 tap or enter it below."
                          : nextField === 2
                            ? "How many guests are coming?"
                            : nextField === 3
                              ? "What is your total budget?"
                              : "All 4 details captured. Generate your plan now or fine-tune below."}
                    </p>
                  </div>
                  <div className="update-tools">
                    <button
                      type="button"
                      className={`voice-icon-sm${isListening ? " stop-btn" : ""}`}
                      onClick={toggleFloatingVoice}
                    >
                      {isListening ? <Square size={12}/> : <Mic size={13}/>} {isListening ? "Stop mic" : "Speak answer"}
                    </button>
                    <button className="text-button" onClick={() => setDraft(undefined)}>Clear</button>
                  </div>
                </div>

                {(nextField >= 0 || draftReady) && (
                  <div className="quick-pick-card" aria-label="Quick-pick answer">
                    <div className="quick-pick-head">
                      <strong>
                        <Sparkles size={14}/>
                        {nextField >= 0 ? `Quick pick · ${fields[nextField].label}` : "Brief complete · Ready to launch"}
                      </strong>
                      <small>{nextField >= 0 ? "1 tap or type below" : "All required details verified"}</small>
                    </div>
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
                          {((draft.currency ?? "INR") === "INR" ? [10000, 25000, 50000, 100000] : [500, 1500, 3000, 5000]).map(amt => (
                            <button
                              key={amt}
                              type="button"
                              className="quick-pick-pill"
                              onClick={() => setDraft({...draft, budget: amt * 100})}
                            >
                              {money(amt * 100, draft.currency ?? "INR")}
                            </button>
                          ))}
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

                <div className="draft-fields">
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

            <details className="manual-plan no-print" hidden={busy} style={busy ? {display: "none"} : undefined}>
              <summary>Use the event form <ChevronDown size={16}/></summary>
              <EventForm onGenerate={generateFromForm} busy={busy}/>
            </details>
            {!draft && !busy && <LandingShowcase mode="home" onTryPrompt={prompt => void sendAssistantText(prompt)}/>}
          </>
        )}
        {current && !busy && !proposal && !pendingConfirmation && <div className="workspace-command-dock">{voicePanel}</div>}
      </main>
      {pendingConfirmation && (
        <div className="guardrail-modal-backdrop no-print" role="presentation">
          <section
            className="guardrail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="guardrail-modal-title"
          >
            <div className="quick-pick-head">
              <strong id="guardrail-modal-title">
                <ShieldAlert size={18}/> Guardrail check confirmation
              </strong>
              <button
                type="button"
                className="voice-icon-sm"
                aria-label="Dismiss confirmation popup"
                onClick={() => void resolvePending("cancel")}
              >
                <X size={13}/>
              </button>
            </div>
            <p className="guardrail-modal-message">{pendingConfirmation.message}</p>
            {(pendingConfirmation.before || pendingConfirmation.after) && (
              <div className="guardrail-impact-grid">
                <div className="guardrail-impact-box">
                  <small>Before</small>
                  <strong>{pendingConfirmation.before ?? "Current state"}</strong>
                </div>
                <div className="guardrail-impact-box is-after">
                  <small>After</small>
                  <strong>{pendingConfirmation.after ?? "Proposed change"}</strong>
                </div>
              </div>
            )}
            {pendingConfirmation.guardrailChecks && pendingConfirmation.guardrailChecks.length > 0 && (
              <ul className="guardrail-check-list" aria-label="Guardrail check results">
                {pendingConfirmation.guardrailChecks.map(check => (
                  <li key={check.id} className="guardrail-check-item" data-status={check.status}>
                    {check.status === "passed" ? <CheckCircle2 size={15}/> : check.status === "warning" ? <AlertTriangle size={15}/> : <ShieldAlert size={15}/>}
                    <div>
                      <strong>{check.label}</strong>
                      <p>{check.detail}</p>
                    </div>
                    <span className={`guardrail-badge ${check.status}`}>{check.status}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="actions">
              <button type="button" className="button primary" onClick={() => void resolvePending("confirm")}>
                <Check size={14}/> Confirm changes
              </button>
              <button type="button" className="button outline" onClick={() => void resolvePending("cancel")}>
                <X size={14}/> Cancel
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
