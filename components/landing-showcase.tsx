"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowRight,
  AudioLines,
  BarChart3,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardList,
  LockKeyhole,
  Mic,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import { agentIds, personas, type AgentId } from "./agents/personas";
import "./landing-showcase.css";

export type LandingShowcaseProps = {
  /** "gate" = LoginGate before sign-in; "home" = Workspace home before opening/creating an event */
  mode: "gate" | "home";
  /** Optional handler invoked when the user launches a sample prompt in "home" mode */
  onTryPrompt?: (prompt: string) => void;
  /** Optional handler in "gate" mode to focus or scroll to the account sign-in card */
  onFocusAuth?: () => void;
};

type TourScenario = {
  id: string;
  tabLabel: string;
  languageBadge: string;
  prompt: string;
  eventName: string;
  statusLabel: string;
  slots: {label: string; value: string}[];
  budgetTotal: string;
  budgetSplit: {name: string; amount: string; pct: number; tone: "lime" | "purple" | "teal" | "coral"}[];
  schedulePreview: {time: string; title: string; phase: "setup" | "event" | "cleanup"}[];
  checklistPreview: {title: string; due: string; done: boolean}[];
};

const TOUR_SCENARIOS: TourScenario[] = [
  {
    id: "hackathon",
    tabLabel: "Hackathon brief",
    languageBadge: "Groq Whisper · English",
    prompt: "Plan a 1-day hackathon in Pune for 60 devs with ₹65,000 budget and vegetarian lunch.",
    eventName: "Signal & Spark Hackathon",
    statusLabel: "Verified · 0 Overlaps",
    slots: [
      {label: "Type", value: "Hackathon"},
      {label: "Date", value: "Jan 26"},
      {label: "Guests", value: "60 devs"},
      {label: "Budget", value: "₹65,000"},
    ],
    budgetTotal: "₹65,000",
    budgetSplit: [
      {name: "Catering & Veg Lunch", amount: "₹30,000", pct: 46, tone: "lime"},
      {name: "Tech, Wi-Fi & Backup", amount: "₹15,000", pct: 23, tone: "purple"},
      {name: "Judging & Ops", amount: "₹12,000", pct: 18, tone: "teal"},
      {name: "Contingency Reserve", amount: "₹8,000", pct: 13, tone: "coral"},
    ],
    schedulePreview: [
      {time: "08:30–09:30", title: "Room Setup & Bandwidth Test", phase: "setup"},
      {time: "09:30–15:30", title: "Kickoff, Build Sprint & Lunch", phase: "event"},
      {time: "15:30–17:30", title: "Demos, Judging & Cleanup", phase: "cleanup"},
    ],
    checklistPreview: [
      {title: "Verify guest Wi-Fi bandwidth with IT", due: "T-3 days", done: true},
      {title: "Collect allergy tags at registration", due: "T-2 days", done: true},
      {title: "Confirm vegetarian catering quote", due: "T-1 day", done: false},
    ],
  },
  {
    id: "birthday",
    tabLabel: "Birthday party",
    languageBadge: "Voice Intake · English",
    prompt: "Plan a garden birthday tomorrow evening for 100 guests with a ₹50,000 ceiling.",
    eventName: "Garden Birthday Celebration",
    statusLabel: "Audited · Balanced",
    slots: [
      {label: "Type", value: "Birthday"},
      {label: "Date", value: "Tomorrow"},
      {label: "Guests", value: "100 guests"},
      {label: "Budget", value: "₹50,000"},
    ],
    budgetTotal: "₹50,000",
    budgetSplit: [
      {name: "Food & Cake", amount: "₹24,000", pct: 48, tone: "lime"},
      {name: "Decor & Lighting", amount: "₹11,000", pct: 22, tone: "purple"},
      {name: "Music & Hosting", amount: "₹9,000", pct: 18, tone: "teal"},
      {name: "Rain & Buffer Reserve", amount: "₹6,000", pct: 12, tone: "coral"},
    ],
    schedulePreview: [
      {time: "16:30–18:00", title: "Lighting Rig & Table Styling", phase: "setup"},
      {time: "18:00–21:30", title: "Welcome, Cake Cutting & Dinner", phase: "event"},
      {time: "21:30–22:30", title: "Vendor Wrap & Venue Reset", phase: "cleanup"},
    ],
    checklistPreview: [
      {title: "Lock menu & gluten-free portions", due: "Morning", done: true},
      {title: "Confirm acoustic soundcheck window", due: "15:00", done: true},
      {title: "Stage covered rain-shelter canopy", due: "16:00", done: false},
    ],
  },
  {
    id: "hinglish",
    tabLabel: "Hinglish voice edit",
    languageBadge: "Groq Whisper · Hinglish",
    prompt: "Food ka budget 5000 badhao aur decoration ka kam karo, guests 120 kar do.",
    eventName: "Live Re-balanced Plan",
    statusLabel: "Guardrail Checked",
    slots: [
      {label: "Action", value: "Redistribute"},
      {label: "Food", value: "+₹5,000"},
      {label: "Decor", value: "-₹5,000"},
      {label: "Guests", value: "120"},
    ],
    budgetTotal: "₹50,000",
    budgetSplit: [
      {name: "Food & Catering (+₹5k)", amount: "₹29,000", pct: 58, tone: "lime"},
      {name: "Decor & Lighting (-₹5k)", amount: "₹6,000", pct: 12, tone: "purple"},
      {name: "Music & Hosting", amount: "₹9,000", pct: 18, tone: "teal"},
      {name: "Contingency Reserve", amount: "₹6,000", pct: 12, tone: "coral"},
    ],
    schedulePreview: [
      {time: "Diff Check", title: "Ceiling preserved at ₹50,000", phase: "setup"},
      {time: "Capacity", title: "Seating scaled to 120 guests", phase: "event"},
      {time: "History", title: "1-click Undo snapshot saved", phase: "cleanup"},
    ],
    checklistPreview: [
      {title: "Update caterer headcount to 120", due: "Updated", done: true},
      {title: "Trim floral arch scope by ₹5,000", due: "Updated", done: true},
      {title: "Verify seating buffer for +20 guests", due: "Pending", done: false},
    ],
  },
];

const TOUR_INTERVAL = 7600;

type WorkflowStepId = "step-1" | "step-2" | "step-3";

const WORKFLOW_STEPS: {id: WorkflowStepId; badge: string; title: string; summary: string}[] = [
  {
    id: "step-1",
    badge: "Step 01",
    title: "Enter or speak 4 details",
    summary: "Speak in English, Hindi, or Hinglish—or fill occasion, date, headcount, and ceiling.",
  },
  {
    id: "step-2",
    badge: "Step 02",
    title: "Mastermind → Workhorse → Audit loop",
    summary: "Three specialized agents build, cross-check, and refine until deterministic checks pass.",
  },
  {
    id: "step-3",
    badge: "Step 03",
    title: "Live voice updates, charts & guardrails",
    summary: "Steer budgets, schedules, and tasks hands-free with strict verification and undo.",
  },
];

const STEP1_PROMPTS = [
  {
    id: "en-hack",
    lang: "English",
    prompt: "Plan a hackathon next week for 150 guests with a budget of 65000 rupees",
    slots: {Event: "Hackathon", Date: "Next week", Guests: "150", Budget: "₹65,000"},
    note: "All 4 required details extracted immediately—zero extra forms needed.",
  },
  {
    id: "hi-bday",
    lang: "Hinglish",
    prompt: "Kal shaam 100 logon ki birthday party rakhni hai, budget 50000 rupaye",
    slots: {Event: "Birthday", Date: "Tomorrow", Guests: "100", Budget: "₹50,000"},
    note: "Groq Whisper auto-detects Hinglish & fills minor-unit INR constraints.",
  },
] as const;

const STEP3_UPDATES = [
  {
    id: "rebalance",
    tag: "Instant Voice Mutation",
    prompt: "Food ka budget 5000 badhao aur decoration ka kam karo",
    beforeLabel: "Food ₹24,000 · Decor ₹11,000",
    afterLabel: "Food ₹29,000 · Decor ₹6,000",
    checks: ["Total ceiling conserved (₹50,000)", "No negative category totals", "Undo stack updated"],
    needsConfirm: false,
  },
  {
    id: "contingency",
    tag: "Guardrail Confirmation Gate",
    prompt: "What if our catering vendor cancels at the last minute?",
    beforeLabel: "Single caterer · ₹24,000",
    afterLabel: "Backup vendor plan · Diff preview",
    checks: ["No unverified bookings invented", "Locked schedule slots preserved", "Awaits explicit user confirmation"],
    needsConfirm: true,
  },
] as const;

type FeatureId = "voice" | "guardrails" | "analytics" | "workspaces";

const VOICE_SAMPLES = [
  {
    lang: "English",
    spoken: "“Plan a corporate mixer next Friday for 80 guests with ₹90,000 budget”",
    parsed: "create_event(type='Corporate', guests=80, budget=90000 INR)",
  },
  {
    lang: "Hindi",
    spoken: "“Kal subah ke event mein 25 mehmaan aur jod do”",
    parsed: "update_guests(guests=+25) · checks room capacity",
  },
  {
    lang: "Hinglish",
    spoken: "“Food ka budget 5000 badhao aur decoration ka kam karo”",
    parsed: "redistribute_budget(from='Decoration', to='Food', amount=5000)",
  },
] as const;

const GUARDRAIL_CHECKS = [
  {
    id: "budget",
    label: "100% Budget Conservation",
    detail: "Itemized costs must match category totals, and categories must sum exactly to the ceiling in integer minor units.",
  },
  {
    id: "exclusivity",
    label: "Exclusive Resource Guard",
    detail: "Detects overlapping time intervals on exclusive rooms or equipment before saving any schedule change.",
  },
  {
    id: "prerequisites",
    label: "Dependency & Deadline Order",
    detail: "Enforces checklist tasks finishing before their linked schedule activity and after prerequisite tasks.",
  },
  {
    id: "confirm",
    label: "Confirmation & Undo Gate",
    detail: "Destructive or high-impact replans show a Before → After diff popup, with 1-click Undo for instant rollback.",
  },
] as const;

const AGENT_LOOP_DETAIL: Record<AgentId, {badge: string; output: string; toneClass: string}> = {
  mastermind: {
    badge: "Delegates & sequences",
    output: "Produces overview, risk register, and dependency-ordered tasks (Budget → Schedule → Checklist).",
    toneClass: "lp-tone-purple",
  },
  workhorse: {
    badge: "Builds & revises",
    output: "Calculates integer minor-unit category splits, setup/event/cleanup slots, and vendor deliverables.",
    toneClass: "lp-tone-lime",
  },
  auditor: {
    badge: "Audits & verifies",
    output: "Runs deterministic validatePlan + adversarial audit; triggers up to 2 targeted correction rounds.",
    toneClass: "lp-tone-coral",
  },
};

export function LandingShowcase({mode, onTryPrompt, onFocusAuth}: LandingShowcaseProps) {
  const [scenarioIndex, setScenarioIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);
  const [tourVisible, setTourVisible] = useState(false);
  const [stageHovered, setStageHovered] = useState(false);
  const [stageFocused, setStageFocused] = useState(false);
  const tourRef = useRef<HTMLDivElement>(null);
  const workflowId = useId();
  const [activeStep, setActiveStep] = useState<WorkflowStepId>("step-1");
  const [selectedPromptIdx, setSelectedPromptIdx] = useState(0);
  const [selectedAgent, setSelectedAgent] = useState<AgentId>("mastermind");
  const [selectedUpdateIdx, setSelectedUpdateIdx] = useState(0);
  const [activeFeature, setActiveFeature] = useState<FeatureId>("voice");
  const [voiceLangIdx, setVoiceLangIdx] = useState(0);
  const [snapshotOpen, setSnapshotOpen] = useState(false);

  useEffect(() => {
    const tour = tourRef.current;
    if (!tour) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inViewport = false;
    const syncVisibility = () => setTourVisible(inViewport && !document.hidden && !motion.matches);
    const observer = new IntersectionObserver(([entry]) => {
      inViewport = entry.isIntersecting;
      syncVisibility();
    }, {rootMargin: "0px 0px -25% 0px"});
    observer.observe(tour);
    document.addEventListener("visibilitychange", syncVisibility);
    motion.addEventListener("change", syncVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", syncVisibility);
      motion.removeEventListener("change", syncVisibility);
    };
  }, []);

  const isPlaying = autoPlay && tourVisible && !stageHovered && !stageFocused;
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setTimeout(() => {
      setScenarioIndex(prev => (prev + 1) % TOUR_SCENARIOS.length);
    }, TOUR_INTERVAL);
    return () => window.clearTimeout(timer);
  }, [isPlaying, scenarioIndex]);

  const scenario = TOUR_SCENARIOS[scenarioIndex];
  const stepPrompt = STEP1_PROMPTS[selectedPromptIdx];
  const stepUpdate = STEP3_UPDATES[selectedUpdateIdx];
  const activeVoice = VOICE_SAMPLES[voiceLangIdx];

  function handleLaunchPrompt(prompt: string) {
    if (onTryPrompt) {
      onTryPrompt(prompt);
      return;
    }
    if (mode === "gate") {
      handleJumpToAuth();
      return;
    }
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Voice command"]');
    if (input) {
      input.focus();
      input.scrollIntoView({block: "center", behavior: "smooth"});
    }
  }

  function handleJumpToAuth() {
    if (onFocusAuth) {
      onFocusAuth();
      return;
    }
    const box = document.querySelector<HTMLElement>(".login-box");
    const usernameInput = document.querySelector<HTMLInputElement>('.login-box input[name="username"]');
    box?.scrollIntoView({block: "center", behavior: "smooth"});
    usernameInput?.focus({preventScroll: true});
  }

  function onTabKeyDown(currentIndex: number, event: KeyboardEvent<HTMLButtonElement>) {
    const count = WORKFLOW_STEPS.length;
    const destinations: Record<string, number> = {
      ArrowRight: (currentIndex + 1) % count,
      ArrowLeft: (currentIndex + count - 1) % count,
      Home: 0,
      End: count - 1,
    };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    const step = WORKFLOW_STEPS[destinations[event.key]];
    setActiveStep(step.id);
    document.getElementById(`${workflowId}-tab-${step.id}`)?.focus();
  }

  return (
    <section
      className={`lp-showcase lp-showcase--${mode}`}
      id={mode === "gate" ? "product-tour" : undefined}
      aria-label="EventPilot AI product tour and guide"
    >
      {/* 1. Animated Hero Preview + Value Prop */}
      <div className="lp-hero-tour" ref={tourRef} data-playing={isPlaying}>
        <div className="lp-tour-topbar">
          <span className="lp-pill-badge">
            <span className="lp-pulse-dot" aria-hidden="true"/>
            Interactive demo
          </span>
          <div className="lp-tour-controls">
            <button
              type="button"
              className="lp-toggle-btn"
              aria-pressed={autoPlay}
              onClick={() => setAutoPlay(prev => !prev)}
            >
              {autoPlay ? <Pause size={13}/> : <Play size={13}/>}
              <span>{autoPlay ? "Pause tour" : "Play tour"}</span>
            </button>
          </div>
        </div>

        <div className="lp-tour-header">
          <div>
            <h2>
              See a brief become <em className="lp-accent-purple">a plan.</em>
            </h2>
            <p className="lp-lead">
              Pick a scenario to see which details EventPilot captures and how they shape the plan.
            </p>
          </div>
          <div className="lp-scenario-pills" role="group" aria-label="Tour scenarios">
            {TOUR_SCENARIOS.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`lp-scenario-pill${idx === scenarioIndex ? " is-active" : ""}`}
                aria-pressed={idx === scenarioIndex}
                onClick={() => {
                  setScenarioIndex(idx);
                  setAutoPlay(false);
                }}
              >
                {item.tabLabel}
                {isPlaying && idx === scenarioIndex && <span className="lp-tour-timer" style={{animationDuration: `${TOUR_INTERVAL}ms`}} aria-hidden="true"/>}
              </button>
            ))}
          </div>
        </div>

        <div
          className="lp-tour-stage"
          key={scenario.id}
          onPointerEnter={event => {if (event.pointerType === "mouse") setStageHovered(true);}}
          onPointerLeave={() => setStageHovered(false)}
          onFocus={() => setStageFocused(true)}
          onBlur={event => {if (!event.currentTarget.contains(event.relatedTarget)) setStageFocused(false);}}
        >
          {/* Left: Voice / Brief Input */}
          <div className="lp-tour-card lp-tour-input">
            <div className="lp-card-kicker">
              <span className="lp-chip-purple">{scenario.languageBadge}</span>
              <span className={`lp-mini-wave${isPlaying ? " is-animated" : ""}`} aria-hidden="true">
                <span/><span/><span/><span/><span/>
              </span>
            </div>
            <blockquote className="lp-prompt-quote">“{scenario.prompt}”</blockquote>
            <div className="lp-slot-strip" aria-label="Extracted plan details">
              {scenario.slots.map((slot, idx) => (
                <div
                  key={slot.label}
                  className="lp-slot-chip"
                  style={{animationDelay: `${idx * 90}ms`}}
                >
                  <small>{slot.label}</small>
                  <strong>{slot.value}</strong>
                </div>
              ))}
            </div>
            <div className="lp-card-actions">
              {mode === "home" ? (
                <button
                  type="button"
                  className="lp-btn-lime"
                  onClick={() => handleLaunchPrompt(scenario.prompt)}
                >
                  Launch this brief <ArrowRight size={15}/>
                </button>
              ) : (
                <button
                  type="button"
                  className="lp-btn-lime"
                  onClick={handleJumpToAuth}
                >
                  Jump to account access <ArrowRight size={15}/>
                </button>
              )}
            </div>
          </div>

          {/* Center Animated Flow Bridge */}
          <div className="lp-flow-bridge" aria-hidden="true">
            <span className="lp-flow-node lp-node-purple">M</span>
            <span className="lp-flow-track"><i/></span>
            <span className="lp-flow-node lp-node-lime">W</span>
            <span className="lp-flow-track"><i/></span>
            <span className="lp-flow-node lp-node-coral">A</span>
          </div>

          {/* Right: Synchronized Verified Plan Preview */}
          <div className="lp-tour-card lp-tour-output">
            <div className="lp-output-head">
              <div>
                <strong>{scenario.eventName}</strong>
                <small>Ceiling {scenario.budgetTotal} · Deterministic + AI Audit</small>
              </div>
              <span className="lp-verified-pill">
                <ShieldCheck size={13}/> {scenario.statusLabel}
              </span>
            </div>

            <div className="lp-output-pillars">
              <div className="lp-pillar">
                <div className="lp-pillar-title">
                  <Wallet size={13}/> Budget split
                </div>
                <ul className="lp-bars-list">
                  {scenario.budgetSplit.map((cat, idx) => (
                    <li key={cat.name}>
                      <div className="lp-bar-meta">
                        <span>{cat.name}</span>
                        <strong>{cat.amount}</strong>
                      </div>
                      <div className="lp-bar-track">
                        <span
                          className={`lp-bar-fill lp-fill-${cat.tone}`}
                          style={{width: `${cat.pct}%`, animationDelay: `${idx * 80}ms`}}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="lp-pillar-stack">
                <div className="lp-pillar">
                  <div className="lp-pillar-title">
                    <CalendarDays size={13}/> Verified schedule
                  </div>
                  <ul className="lp-mini-timeline">
                    {scenario.schedulePreview.map(slot => (
                      <li key={slot.title} className={`lp-phase-${slot.phase}`}>
                        <span>{slot.time}</span>
                        <strong>{slot.title}</strong>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="lp-pillar">
                  <div className="lp-pillar-title">
                    <ClipboardList size={13}/> Linked checklist
                  </div>
                  <ul className="lp-mini-tasks">
                    {scenario.checklistPreview.map(task => (
                      <li key={task.title}>
                        <span className={`lp-task-dot${task.done ? " is-done" : ""}`}>
                          {task.done && <Check size={10}/>}
                        </span>
                        <span className="lp-task-text">{task.title}</span>
                        <small>{task.due}</small>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Interactive "How to Use EventPilot AI" 3-Step Animated Workflow */}
      <div className="lp-workflow-section">
        <div className="lp-section-head">
          <div>
            <span className="lp-eyebrow">How to use EventPilot AI</span>
            <h3>Three steps from spoken idea to audited event plan</h3>
          </div>
          <p className="lp-section-sub">
            Select a step below to inspect the live workflow, agent loop, and sample commands.
          </p>
        </div>

        <div className="lp-step-tabs" role="tablist" aria-label="How to use EventPilot AI steps">
          {WORKFLOW_STEPS.map((step, idx) => {
            const isSelected = activeStep === step.id;
            return (
              <button
                key={step.id}
                id={`${workflowId}-tab-${step.id}`}
                role="tab"
                type="button"
                aria-selected={isSelected}
                aria-controls={isSelected ? `${workflowId}-panel` : undefined}
                tabIndex={isSelected ? 0 : -1}
                className={`lp-step-tab${isSelected ? " is-selected" : ""}`}
                onClick={() => setActiveStep(step.id)}
                onKeyDown={event => onTabKeyDown(idx, event)}
              >
                <span className="lp-step-num">{step.badge}</span>
                <strong>{step.title}</strong>
                <small>{step.summary}</small>
              </button>
            );
          })}
        </div>

        <div
          id={`${workflowId}-panel`}
          role="tabpanel"
          aria-labelledby={`${workflowId}-tab-${activeStep}`}
          className="lp-step-panel"
          key={activeStep}
        >
          {activeStep === "step-1" && (
            <div className="lp-step-grid">
              <div className="lp-step-visual">
                <div className="lp-visual-head">
                  <strong>Live 4-Slot Intake Extraction</strong>
                  <span className="lp-chip-lime">Strict clarity · No invented dates</span>
                </div>
                <div className="lp-intake-cards">
                  {Object.entries(stepPrompt.slots).map(([label, val], idx) => (
                    <div
                      key={label}
                      className="lp-intake-slot"
                      style={{animationDelay: `${idx * 100}ms`}}
                    >
                      <span>{label}</span>
                      <strong>{val}</strong>
                      <small><CheckCircle2 size={12}/> Ready</small>
                    </div>
                  ))}
                </div>
                <p className="lp-visual-caption">{stepPrompt.note}</p>
              </div>

              <div className="lp-sample-list">
                <strong>Try a sample prompt preview</strong>
                {STEP1_PROMPTS.map((item, idx) => (
                  <div
                    key={item.id}
                    className={`lp-sample-card${selectedPromptIdx === idx ? " is-active" : ""}`}
                  >
                    <div className="lp-sample-top">
                      <span className="lp-chip-purple">{item.lang}</span>
                      <button
                        type="button"
                        className="lp-mini-btn"
                        aria-pressed={selectedPromptIdx === idx}
                        onClick={() => setSelectedPromptIdx(idx)}
                      >
                        {selectedPromptIdx === idx ? "Inspecting" : "Preview slots"}
                      </button>
                    </div>
                    <p>“{item.prompt}”</p>
                    {mode === "home" && (
                      <button
                        type="button"
                        className="lp-inline-launch"
                        onClick={() => handleLaunchPrompt(item.prompt)}
                      >
                        Load in planner <ArrowRight size={13}/>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeStep === "step-2" && (
            <div className="lp-step-grid">
              <div className="lp-step-visual">
                <div className="lp-visual-head">
                  <strong>Multi-Agent Live Audit Loop</strong>
                  <span className="lp-chip-purple">
                    <RefreshCw size={12}/> Up to 2 targeted revision rounds
                  </span>
                </div>
                <div className="lp-agent-pills" role="group" aria-label="Inspect planning agents">
                  {agentIds.map((id, idx) => {
                    const persona = personas[id];
                    const active = selectedAgent === id;
                    const meta = AGENT_LOOP_DETAIL[id];
                    return (
                      <button
                        key={id}
                        type="button"
                        data-lp-agent={id}
                        aria-pressed={active}
                        className={`lp-agent-pill ${meta.toneClass}${active ? " is-active" : ""}`}
                        onClick={() => setSelectedAgent(id)}
                      >
                        <Image
                          src={persona.image}
                          alt=""
                          width={40}
                          height={40}
                          unoptimized
                          className="lp-agent-avatar"
                        />
                        <span>
                          <strong>{idx + 1}. {persona.name}</strong>
                          <small>{meta.badge}</small>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="lp-loop-connector" aria-hidden="true">
                  <span>Briefing</span>
                  <span className="lp-loop-beam"><i/></span>
                  <span>Build</span>
                  <span className="lp-loop-beam"><i/></span>
                  <span>Audit &amp; Stamp</span>
                </div>
              </div>

              <div className="lp-agent-spotlight" data-lp-agent={selectedAgent}>
                <div className="lp-spotlight-head">
                  <Image
                    src={personas[selectedAgent].image}
                    alt=""
                    width={52}
                    height={52}
                    unoptimized
                    className="lp-spotlight-avatar"
                  />
                  <div>
                    <span className="lp-chip-purple">{personas[selectedAgent].role}</span>
                    <h4>{personas[selectedAgent].name}</h4>
                  </div>
                </div>
                <p className="lp-spotlight-quote">“{personas[selectedAgent].introduction}”</p>
                <div className="lp-spotlight-detail">
                  <strong>Live execution responsibility</strong>
                  <p>{AGENT_LOOP_DETAIL[selectedAgent].output}</p>
                </div>
              </div>
            </div>
          )}

          {activeStep === "step-3" && (
            <div className="lp-step-grid">
              <div className="lp-step-visual">
                <div className="lp-visual-head">
                  <strong>Guardrail Verification &amp; Live Diff</strong>
                  <span className={stepUpdate.needsConfirm ? "lp-chip-coral" : "lp-chip-lime"}>
                    {stepUpdate.tag}
                  </span>
                </div>
                <div className="lp-diff-box">
                  <div className="lp-diff-col">
                    <small>Before</small>
                    <strong>{stepUpdate.beforeLabel}</strong>
                  </div>
                  <ArrowRight size={16} className="lp-diff-arrow" aria-hidden="true"/>
                  <div className="lp-diff-col lp-diff-after">
                    <small>After check</small>
                    <strong>{stepUpdate.afterLabel}</strong>
                  </div>
                </div>
                <ul className="lp-check-list">
                  {stepUpdate.checks.map(chk => (
                    <li key={chk}>
                      <ShieldCheck size={14}/> <span>{chk}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="lp-sample-list">
                <strong>Live voice &amp; guardrail scenarios</strong>
                {STEP3_UPDATES.map((item, idx) => (
                  <div
                    key={item.id}
                    className={`lp-sample-card${selectedUpdateIdx === idx ? " is-active" : ""}`}
                  >
                    <div className="lp-sample-top">
                      <span className="lp-chip-lime">{item.tag}</span>
                      <button
                        type="button"
                        className="lp-mini-btn"
                        aria-pressed={selectedUpdateIdx === idx}
                        onClick={() => setSelectedUpdateIdx(idx)}
                      >
                        {selectedUpdateIdx === idx ? "Viewing diff" : "Preview check"}
                      </button>
                    </div>
                    <p>“{item.prompt}”</p>
                    {mode === "home" && (
                      <button
                        type="button"
                        className="lp-inline-launch"
                        onClick={() => handleLaunchPrompt(item.prompt)}
                      >
                        Try this command <ArrowRight size={13}/>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3. Interactive Feature Highlights & Demo Callout */}
      <div className="lp-features-section">
        <div className="lp-section-head">
          <div>
            <span className="lp-eyebrow">Built for real-world reliability</span>
            <h3>Explore the core capabilities</h3>
          </div>
          <p className="lp-section-sub">
            Click any capability card to inspect live voice examples, guardrail rules, and analytics.
          </p>
        </div>

        <div className="lp-feature-grid">
          <div className={`lp-feature-card${activeFeature === "voice" ? " is-expanded" : ""}`}>
            <button
              type="button"
              className="lp-feature-head"
              aria-expanded={activeFeature === "voice"}
              onClick={() => setActiveFeature("voice")}
            >
              <span className="lp-feature-icon lp-icon-purple"><Mic size={18}/></span>
              <span>
                <strong>Multilingual Groq Whisper Voice</strong>
                <small>Auto-detects English, Hindi &amp; Hinglish with VAD pause-to-send.</small>
              </span>
            </button>
            <div className="lp-feature-body">
              <div className="lp-lang-pills" role="group" aria-label="Voice language samples">
                {VOICE_SAMPLES.map((sample, idx) => (
                  <button
                    key={sample.lang}
                    type="button"
                    className={`lp-mini-btn${voiceLangIdx === idx ? " is-active" : ""}`}
                    aria-pressed={voiceLangIdx === idx}
                    onClick={() => {
                      setActiveFeature("voice");
                      setVoiceLangIdx(idx);
                    }}
                  >
                    {sample.lang}
                  </button>
                ))}
              </div>
              <div className="lp-code-preview">
                <p>{activeVoice.spoken}</p>
                <code>{activeVoice.parsed}</code>
              </div>
            </div>
          </div>

          <div className={`lp-feature-card${activeFeature === "guardrails" ? " is-expanded" : ""}`}>
            <button
              type="button"
              className="lp-feature-head"
              aria-expanded={activeFeature === "guardrails"}
              onClick={() => setActiveFeature("guardrails")}
            >
              <span className="lp-feature-icon lp-icon-lime"><ShieldCheck size={18}/></span>
              <span>
                <strong>Strict Audit &amp; Guardrail Checks</strong>
                <small>Deterministic validation + Devil’s Advocate checks catch errors before you commit.</small>
              </span>
            </button>
            <div className="lp-feature-body">
              <ul className="lp-guardrail-pills">
                {GUARDRAIL_CHECKS.map(rule => (
                  <li key={rule.id}>
                    <strong>{rule.label}</strong>
                    <small>{rule.detail}</small>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className={`lp-feature-card${activeFeature === "analytics" ? " is-expanded" : ""}`}>
            <button
              type="button"
              className="lp-feature-head"
              aria-expanded={activeFeature === "analytics"}
              onClick={() => setActiveFeature("analytics")}
            >
              <span className="lp-feature-icon lp-icon-teal"><BarChart3 size={18}/></span>
              <span>
                <strong>Recharts Budget Analytics</strong>
                <small>Interactive Pie &amp; Planned-vs-Actual Bar charts track every minor unit spent.</small>
              </span>
            </button>
            <div className="lp-feature-body">
              <div className="lp-mini-chart" aria-label="Sample planned versus actual budget bars">
                {[
                  {cat: "Catering", planned: 92, actual: 68},
                  {cat: "Tech/AV", planned: 54, actual: 40},
                  {cat: "Reserve", planned: 32, actual: 0},
                ].map(row => (
                  <div key={row.cat} className="lp-chart-row">
                    <span>{row.cat}</span>
                    <div className="lp-chart-tracks">
                      <span className="lp-chart-plan" style={{width: `${row.planned}%`}}/>
                      <span className="lp-chart-actual" style={{width: `${row.actual}%`}}/>
                    </div>
                  </div>
                ))}
                <div className="lp-chart-legend">
                  <span><i className="lp-dot-purple"/> Planned</span>
                  <span><i className="lp-dot-lime"/> Actual spend</span>
                </div>
              </div>
            </div>
          </div>

          <div className={`lp-feature-card${activeFeature === "workspaces" ? " is-expanded" : ""}`}>
            <button
              type="button"
              className="lp-feature-head"
              aria-expanded={activeFeature === "workspaces"}
              onClick={() => setActiveFeature("workspaces")}
            >
              <span className="lp-feature-icon lp-icon-coral"><LockKeyhole size={18}/></span>
              <span>
                <strong>User-Specific Workspaces</strong>
                <small>Private account isolation, version restore snapshots, JSON &amp; Print/PDF export.</small>
              </span>
            </button>
            <div className="lp-feature-body">
              <div className="lp-workspace-metrics">
                <div><Users size={14}/> <span>Isolated per username</span></div>
                <div><RefreshCw size={14}/> <span>Version restore keeps expenses</span></div>
                <div><AudioLines size={14}/> <span>Spoken + visual confirmations</span></div>
              </div>
            </div>
          </div>
        </div>

        {/* Demo Callout with /example link */}
        <div className="lp-demo-callout" id={mode === "gate" ? "verified-example" : undefined}>
          <div className="lp-demo-copy">
            <span className="lp-chip-lime">
              <Sparkles size={12}/> Verified Production Snapshot
            </span>
            <h4>Inspect the Signal &amp; Spark Hackathon run</h4>
            <p>
              See a real recorded Gemini multi-agent execution: Mastermind’s task DAG, Workhorse’s ₹65,000
              allocation, and Devil’s Advocate’s zero-issue sign-off—no API key required.
            </p>
            {mode === "gate" && (
              <p className="lp-demo-note">
                Sign in above to open the full interactive route, or toggle a quick preview right here.
              </p>
            )}
          </div>
          <div className="lp-demo-actions">
            <Link href="/example" className="lp-btn-lime lp-demo-link">
              Live verified run <ArrowRight size={15}/>
            </Link>
            {mode === "gate" && (
              <button
                type="button"
                className="lp-btn-outline"
                aria-expanded={snapshotOpen}
                onClick={() => setSnapshotOpen(prev => !prev)}
              >
                {snapshotOpen ? "Hide inline preview" : "Preview verified run"}
              </button>
            )}
          </div>
        </div>

        {mode === "gate" && snapshotOpen && (
          <div className="lp-snapshot-drawer" aria-label="Signal and Spark verified snapshot preview">
            <div className="lp-snapshot-stats">
              <div><small>Guests</small><strong>60 devs</strong></div>
              <div><small>Ceiling</small><strong>₹65,000 INR</strong></div>
              <div><small>Schedule</small><strong>08:30 – 17:30</strong></div>
              <div><small>Audit status</small><strong className="lp-text-lime">Approved · 0 findings</strong></div>
            </div>
            <p className="lp-snapshot-desc">
              Mastermind broke the brief into 3 dependent tasks, Workhorse allocated ₹30,000 for vegetarian catering,
              ₹15,000 for Wi-Fi/equipment, ₹12,000 for mentoring/judging, and ₹8,000 contingency, and Devil’s Advocate
              verified zero exclusive-room overlaps.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
