"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Tab } from "@/components/dashboard/dashboard";
import { useEvents } from "@/components/use-events";
import { LoginGate } from "@/components/login-gate";
import { useRecording, type RecordingMeta } from "@/components/voice/use-recording";
import {
  buildContextSnapshot,
  executeToolCall,
  replacePlan,
  type ClarificationField,
  type ExecutorRuntime,
  type GuardrailCheck,
  type PendingConfirmation,
  type ToolExecutionRecord,
  type UndoEntry,
} from "@/lib/assistant/executor";
import { detectLanguageFromInput, pickVoiceForLanguage, speechBcp47 } from "@/lib/assistant/language";
import { AssistantLanguage, TOOL_PURPOSE_LABELS, validateToolCall, type ParsedToolCall } from "@/lib/assistant/tools";
import { requestPlan } from "@/lib/orchestration/stream";
import type { Activity, PartialSectionUpdate, Plan, Replan, Requirements } from "@/lib/schemas/plan";
import type { LocalEvent } from "@/lib/storage/events";
import { localDate } from "@/lib/utils/format";
import { intakeDetails, spokenBudgetAnswer } from "@/lib/voice/interpret";

export type AssistantUiState =
  | "idle"
  | "opening"
  | "listening"
  | "transcribing"
  | "processing"
  | "executing"
  | "speaking"
  | "awaiting-confirmation"
  | "error";

export type ConversationEntry = {
  id: string;
  role: "user" | "assistant";
  text: string;
  language?: AssistantLanguage;
  tools?: ToolExecutionRecord[];
};

export type PartialDraftState = {
  overview?: string;
  assumptions?: string[];
  risks?: Plan["risks"];
  tasks?: Plan["tasks"];
  requirements?: Requirements;
  budget?: Plan["budget"];
  schedule?: Plan["schedule"];
  checklist?: Plan["checklist"];
  audit?: Plan["audit"];
  validationIssues?: Plan["validationIssues"];
  status?: Plan["status"];
};

export type GuardrailSummary = {
  id: string;
  purpose: string;
  status: "passed" | "warning" | "blocked";
  checks: GuardrailCheck[];
  before?: string;
  after?: string;
};

export type ClarificationPrompt = {
  id: string;
  choices: string[];
  field?: ClarificationField;
  question: string;
};

export type AssistantContextValue = {
  eventsStore: ReturnType<typeof useEvents>;
  currentEvent?: LocalEvent;
  screen: "new" | "events";
  setScreen: (screen: "new" | "events") => void;
  tab: Tab;
  setTab: (tab: Tab) => void;
  draft?: Partial<Requirements>;
  setDraft: (draft?: Partial<Requirements>) => void;
  proposal?: {id: string; plan: Plan; activity: Activity[]};
  setProposal: (proposal?: {id: string; plan: Plan; activity: Activity[]}) => void;
  busy: boolean;
  activity: Activity[];
  setActivity: (items: Activity[]) => void;
  partialDraft?: PartialDraftState;
  notice: string;
  setNotice: (text: string) => void;
  highlight?: {id: string; tick: number};
  triggerHighlight: (id: string) => void;
  runMultiAgentPlan: (
    payload: {requirements: Requirements; today: string} | Replan,
    onGreeting?: (activity: Activity) => void,
  ) => Promise<{plan?: Plan; activity: Activity[]}>;
  cancelActiveWork: () => void;
  // Floating assistant controls
  assistantState: AssistantUiState;
  assistantOpen: boolean;
  setAssistantOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  conversation: ConversationEntry[];
  resetChat: () => void;
  recording: ReturnType<typeof useRecording>;
  autoNavigate: boolean;
  setAutoNavigate: (value: boolean) => void;
  muted: boolean;
  setMuted: (value: boolean) => void;
  pendingConfirmation?: PendingConfirmation;
  guardrailChecks: GuardrailCheck[];
  guardrailSummary?: GuardrailSummary;
  dismissGuardrailChecks: () => void;
  clarification?: ClarificationPrompt;
  clearClarification: () => void;
  undoStack: UndoEntry[];
  assistantError: string;
  sendAssistantText: (text: string, meta?: RecordingMeta) => Promise<void>;
  toggleFloatingVoice: () => void;
  undoLast: () => Promise<void>;
  resolvePending: (decision: "confirm" | "cancel") => Promise<void>;
};

const AssistantContext = createContext<AssistantContextValue | null>(null);

export function useAssistant() {
  const ctx = useContext(AssistantContext);
  if (!ctx) throw new Error("useAssistant must be used inside AssistantProvider");
  return ctx;
}

export function AssistantProvider({children}: {children: ReactNode}) {
  const eventsStore = useEvents();
  if (!eventsStore.user || !eventsStore.ready) return <LoginGate store={eventsStore}/>;
  return <SignedInAssistant key={eventsStore.user.id} eventsStore={eventsStore}>{children}</SignedInAssistant>;
}

function SignedInAssistant({children, eventsStore}: {children: ReactNode; eventsStore: ReturnType<typeof useEvents>}) {
  const {events, active, select, save} = eventsStore;
  const currentEvent = useMemo(() => events.find(e => e.id === active), [events, active]);
  const pathname = usePathname();
  const router = useRouter();

  const [screen, setScreen] = useState<"new" | "events">("new");
  const [tab, setTab] = useState<Tab>("Overview");
  const [draft, setDraft] = useState<Partial<Requirements>>();
  const [proposal, setProposal] = useState<{id: string; plan: Plan; activity: Activity[]}>();
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [partialDraft, setPartialDraft] = useState<PartialDraftState>();
  const [notice, setNotice] = useState("");
  const [highlight, setHighlight] = useState<{id: string; tick: number}>();

  const [assistantOpen, setAssistantOpen] = useState(false);
  const [conversation, setConversation] = useState<ConversationEntry[]>([]);
  const [processingPhase, setProcessingPhase] = useState<"idle" | "processing" | "executing" | "speaking">("idle");
  const [autoNavigate, setAutoNavigate] = useState(true);
  const [muted, setMuted] = useState(false);
  const [assistantError, setAssistantError] = useState("");
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation>();
  const [guardrailSummary, setGuardrailSummary] = useState<GuardrailSummary>();
  const [clarification, setClarification] = useState<ClarificationPrompt>();
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [lastModified, setLastModifiedState] = useState<{section?: string; category?: string}>({});

  const plannerAbort = useRef<AbortController | null>(null);
  const assistantAbort = useRef<AbortController | null>(null);
  const speakingRef = useRef(false);
  const echoGuardUntil = useRef(0);
  const logRef = useRef<Activity[]>([]);

  // Refs synced to latest state so multi-step tool execution inside one request always sees fresh values.
  const latestRef = useRef({
    events,
    currentEvent,
    draft,
    screen,
    tab,
    autoNavigate,
    proposal,
    pendingConfirmation,
    lastModified,
    pathname,
    undoStack,
    conversation,
    muted,
  });
  useEffect(() => {
    latestRef.current = {
      events,
      currentEvent,
      draft,
      screen,
      tab,
      autoNavigate,
      proposal,
      pendingConfirmation,
      lastModified,
      pathname,
      undoStack,
      conversation,
      muted,
    };
  });

  const triggerHighlight = useCallback((id: string) => {
    setHighlight(prev => ({id, tick: (prev?.tick ?? 0) + 1}));
  }, []);

  // Scroll highlighted dashboard element into view whenever highlight updates.
  useEffect(() => {
    if (!highlight?.id) return;
    const timer = setTimeout(() => {
      const element = document.querySelector(`[data-highlight-id="${highlight.id}"]`);
      if (element) {
        element.scrollIntoView({behavior: "smooth", block: "center"});
        element.classList.remove("ai-highlight");
        void (element as HTMLElement).offsetWidth;
        element.classList.add("ai-highlight");
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [highlight]);

  const stopSpeaking = useCallback(() => {
    speakingRef.current = false;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setProcessingPhase(prev => (prev === "speaking" ? "idle" : prev));
  }, []);

  const speakMultilingual = useCallback((text: string, lang: AssistantLanguage) => {
    if (latestRef.current.muted || typeof window === "undefined" || !("speechSynthesis" in window) || !text.trim()) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = speechBcp47(lang);
      const voices = window.speechSynthesis.getVoices();
      const chosen = pickVoiceForLanguage(voices, lang);
      if (chosen) utterance.voice = chosen;
      utterance.rate = 1.02;
      utterance.pitch = 1.0;
      speakingRef.current = true;
      setProcessingPhase("speaking");
      const finish = () => {
        speakingRef.current = false;
        echoGuardUntil.current = Date.now() + 280;
        setProcessingPhase(prev => (prev === "speaking" ? "idle" : prev));
      };
      utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
    } catch {
      speakingRef.current = false;
    }
  }, []);

  const appendEntry = useCallback((entry: Omit<ConversationEntry, "id">) => {
    const id = crypto.randomUUID();
    setConversation(prev => [...prev.slice(-29), {...entry, id}]);
    return id;
  }, []);

  const updateEntry = useCallback((id: string, patch: Partial<ConversationEntry>) => {
    setConversation(prev => prev.map(item => (item.id === id ? {...item, ...patch} : item)));
  }, []);

  const runMultiAgentPlan = useCallback(async (
    payload: {requirements: Requirements; today: string} | Replan,
    onGreeting?: (item: Activity) => void,
  ): Promise<{plan?: Plan; activity: Activity[]}> => {
    if (plannerAbort.current) return {activity: logRef.current};
    const request = new AbortController();
    plannerAbort.current = request;
    logRef.current = [];
    setNotice("");
    setActivity([]);
    setPartialDraft(undefined);
    setBusy(true);

    try {
      const plan = await requestPlan(
        "previous" in payload ? {...payload, asOf: new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)} : payload,
        item => {
          logRef.current = [...logRef.current, item].slice(-200);
          setActivity(logRef.current);
          onGreeting?.(item);
        },
        request.signal,
        (partial: PartialSectionUpdate) => {
          setPartialDraft(prev => {
            const next = {...prev};
            if (partial.section === "brief") Object.assign(next, partial.data);
            else if (partial.section === "budget") next.budget = partial.data;
            else if (partial.section === "schedule") next.schedule = partial.data;
            else if (partial.section === "checklist") next.checklist = partial.data;
            else if (partial.section === "audit") Object.assign(next, partial.data);
            return next;
          });
        },
      );
      return {plan, activity: logRef.current};
    } catch (err) {
      const message = request.signal.aborted ? "Planning stopped." : err instanceof Error ? err.message : "Planning failed.";
      setNotice(message);
      return {activity: logRef.current};
    } finally {
      plannerAbort.current = null;
      setBusy(false);
      setPartialDraft(undefined);
    }
  }, []);

  const buildRuntime = useCallback((): ExecutorRuntime => {
    const state = latestRef.current;
    return {
      events: state.events,
      activeEvent: state.currentEvent,
      draft: state.draft,
      currentScreen: state.pathname === "/example" ? "example" : state.currentEvent ? "dashboard" : state.screen,
      activeTab: state.tab,
      autoNavigate: state.autoNavigate,
      lastModifiedCategory: state.lastModified.category,
      pendingConfirmation: state.pendingConfirmation,
      hasActiveProposal: !!state.proposal,
      setDraft: next => {
        latestRef.current.draft = next;
        setDraft(next);
      },
      setScreen: next => {
        latestRef.current.screen = next;
        setScreen(next);
      },
      setTab: next => {
        latestRef.current.tab = next;
        setTab(next);
      },
      selectEvent: id => {
        latestRef.current.currentEvent = id ? latestRef.current.events.find(e => e.id === id) : undefined;
        select(id);
      },
      saveEvent: evt => {
        const exists = latestRef.current.events.some(e => e.id === evt.id);
        latestRef.current.events = exists
          ? latestRef.current.events.map(e => (e.id === evt.id ? evt : e))
          : [evt, ...latestRef.current.events];
        if (latestRef.current.currentEvent?.id === evt.id || !latestRef.current.currentEvent) {
          latestRef.current.currentEvent = evt;
        }
        save(evt);
      },
      navigateRoute: path => {
        if (latestRef.current.pathname !== path) router.push(path);
      },
      triggerHighlight,
      pushUndo: entry => {
        latestRef.current.undoStack = [...latestRef.current.undoStack.slice(-14), entry];
        setUndoStack(latestRef.current.undoStack);
      },
      popUndo: steps => {
        const currentStack = latestRef.current.undoStack;
        if (!currentStack.length) return undefined;
        const count = Math.min(steps, currentStack.length);
        const target = currentStack[currentStack.length - count];
        latestRef.current.undoStack = currentStack.slice(0, Math.max(0, currentStack.length - count));
        setUndoStack(latestRef.current.undoStack);
        return target;
      },
      setPendingConfirmation: next => {
        latestRef.current.pendingConfirmation = next;
        setPendingConfirmation(next);
      },
      resolveProposal: async decision => {
        const activeProp = latestRef.current.proposal;
        const activeEvt = latestRef.current.currentEvent;
        if (!activeProp || !activeEvt || activeEvt.id !== activeProp.id) return false;
        if (decision === "cancel") {
          setProposal(undefined);
          return true;
        }
        setUndoStack(prev => [...prev.slice(-14), {
          label: "Accept What-If replan",
          previousEvent: activeEvt,
          previousTab: latestRef.current.tab,
          section: "overview",
        }]);
        save({...replacePlan(activeEvt, activeProp.plan), activity: activeProp.activity});
        setProposal(undefined);
        if (latestRef.current.autoNavigate) setTab("Overview");
        return true;
      },
      generatePlan: async requirements => {
        const result = await runMultiAgentPlan({requirements, today: localDate()});
        if (!result.plan) return undefined;
        const id = crypto.randomUUID();
        const saved: LocalEvent = {
          id,
          name: requirements.name || requirements.type,
          plan: result.plan,
          expenses: [],
          versions: [],
          activity: result.activity,
        };
        save(saved);
        select(id);
        setTab("Overview");
        return result.plan;
      },
      runReplan: async request => {
        const activeEvt = latestRef.current.currentEvent;
        if (!activeEvt) return undefined;
        const result = await runMultiAgentPlan(request);
        if (!result.plan) return undefined;
        setProposal({id: activeEvt.id, plan: result.plan, activity: result.activity});
        return result.plan;
      },
      setLastModified: (section, category) => setLastModifiedState({section, category}),
    };
  }, [router, runMultiAgentPlan, save, select, triggerHighlight]);

  const executeAndReply = useCallback(async (calls: ParsedToolCall[], language: AssistantLanguage) => {
    setProcessingPhase("executing");
    setGuardrailSummary(undefined);
    const entryId = appendEntry({
      role: "assistant",
      text: "Working on that…",
      language,
      tools: calls.map((c, idx) => ({
        id: `${idx}-${c.name}`,
        toolName: c.name,
        purpose: TOOL_PURPOSE_LABELS[c.name],
        status: "running",
        steps: ["Preparing execution"],
      })),
    });

    const records: ToolExecutionRecord[] = [];
    const replies: string[] = [];

    for (let i = 0; i < calls.length; i++) {
      const call = calls[i];
      const runtime = buildRuntime();
      const res = await executeToolCall(call, language, runtime);
      const record: ToolExecutionRecord = {
        id: `${i}-${call.name}`,
        toolName: call.name,
        purpose: TOOL_PURPOSE_LABELS[call.name],
        status: res.status,
        steps: res.steps,
        before: res.before,
        after: res.after,
        highlightId: res.highlightId,
        guardrailChecks: res.guardrailChecks,
        clarificationChoices: res.clarificationChoices,
        clarificationField: res.clarificationField,
      };
      records.push(record);
      replies.push(res.reply);
      updateEntry(entryId, {
        text: replies.join(" "),
        tools: [...records, ...calls.slice(i + 1).map((c, idx) => ({
          id: `${i + 1 + idx}-${c.name}`,
          toolName: c.name,
          purpose: TOOL_PURPOSE_LABELS[c.name],
          status: "running" as const,
          steps: ["Queued"],
        }))],
      });
      if (res.awaitingConfirmation) break;
    }

    const mergedChecksMap = new Map<string, GuardrailCheck>();
    let lastWithChecks: ToolExecutionRecord | undefined;
    for (const rec of records) {
      if (rec.guardrailChecks?.length) {
        lastWithChecks = rec;
        for (const chk of rec.guardrailChecks) mergedChecksMap.set(chk.id, chk);
      }
    }
    if (mergedChecksMap.size > 0 && lastWithChecks) {
      const mergedChecks = [...mergedChecksMap.values()];
      const status = mergedChecks.some(c => c.status === "blocked")
        ? "blocked"
        : mergedChecks.some(c => c.status === "warning")
          ? "warning"
          : "passed";
      setGuardrailSummary({
        id: crypto.randomUUID(),
        purpose: lastWithChecks.purpose,
        status,
        checks: mergedChecks,
        before: lastWithChecks.before,
        after: lastWithChecks.after,
      });
    }

    const lastClarificationRec = records.findLast(
      rec => !!rec.clarificationChoices?.length && rec.clarificationField !== "confirm",
    );
    if (lastClarificationRec?.clarificationChoices?.length) {
      setClarification({
        id: crypto.randomUUID(),
        choices: lastClarificationRec.clarificationChoices,
        field: lastClarificationRec.clarificationField,
        question: replies.at(-1) ?? "",
      });
    } else {
      setClarification(undefined);
    }

    const finalReply = replies.join(" ");
    updateEntry(entryId, {text: finalReply, tools: records});
    setProcessingPhase("idle");
    speakMultilingual(finalReply, language);
  }, [appendEntry, buildRuntime, speakMultilingual, updateEntry]);

  const sendAssistantText = useCallback(async (rawText: string, meta?: RecordingMeta) => {
    const text = rawText.trim();
    if (!text) return;
    stopSpeaking();
    setAssistantError("");
    setClarification(undefined);
    setAssistantOpen(true);
    const detected = detectLanguageFromInput(text, meta?.language);
    appendEntry({role: "user", text, language: detected});

    const state = latestRef.current;
    if (plannerAbort.current) {
      if (/^(cancel|stop|ruko|band karo)\b/i.test(text)) {
        plannerAbort.current.abort();
        appendEntry({role: "assistant", text: "Stopped the active planning run.", language: detected});
        return;
      }
      appendEntry({role: "assistant", text: "The planning crew is currently working. Say cancel to stop the run.", language: detected});
      return;
    }

    assistantAbort.current?.abort();
    const request = new AbortController();
    assistantAbort.current = request;
    setProcessingPhase("processing");

    try {
      const answer = text.toLowerCase().replace(/[.!?।]+$/, "").trim();
      const cancel = /^(?:no|cancel|keep (?:the )?(?:current )?budget|keep it|nahi|nahin|नहीं|रद्द करो)$/.test(answer);
      if (state.pendingConfirmation?.budgetReview) {
        const amount = spokenBudgetAnswer(text);
        const budget = Number.isFinite(amount) ? amount / 100 : undefined;
        await executeAndReply([{name: "confirm_pending_action", args: {decision: cancel ? "cancel" : "confirm", budget}}], detected);
        return;
      }
      const accept = /^(?:yes|confirm|confirm changes|accept|accept changes|apply|apply changes|haan|हाँ)$/.test(answer);
      if ((state.pendingConfirmation || state.proposal) && (cancel || accept)) {
        await executeAndReply([{name: "confirm_pending_action", args: {decision: cancel ? "cancel" : "confirm"}}], detected);
        return;
      }
      if (!state.currentEvent && state.screen === "new" && state.draft?.type && state.draft.date && state.draft.guests && !state.draft.budget) {
        const budget = spokenBudgetAnswer(text);
        if (budget > 0) {
          await executeAndReply([{name: "create_event", args: {budget: budget / 100}}], detected);
          return;
        }
      }
      // Persist clear intake details immediately so the interface never depends on a model choosing a tool.
      const captured = !state.currentEvent && state.screen === "new" && state.pathname !== "/example" && !state.pendingConfirmation && !state.proposal
        ? intakeDetails(text, state.draft, localDate()) : undefined;
      if (captured && (!captured.date || captured.date >= localDate())) {
        const hadDraft = !!state.draft;
        const merged = {...state.draft, ...captured};
        latestRef.current.draft = merged;
        setDraft(merged);
        if (hadDraft && Object.keys(captured).length === 1 && captured.date && !captured.type) {
          const call = validateToolCall("create_event", {date: captured.date});
          if (call) { await executeAndReply([call], detected); return; }
        }
      }
      const snapshot = buildContextSnapshot({
        currentPath: state.pathname,
        currentScreen: state.pathname === "/example" ? "example" : state.currentEvent ? "dashboard" : state.screen,
        activeTab: state.tab,
        events: state.events,
        activeEvent: state.currentEvent,
        draft: state.draft,
        pendingConfirmation: state.pendingConfirmation,
        hasActiveProposal: !!state.proposal,
        undoEntry: state.undoStack.at(-1),
        lastModifiedSection: state.lastModified.section,
        lastModifiedCategory: state.lastModified.category,
      });

      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        signal: request.signal,
        body: JSON.stringify({
          message: text,
          whisperLanguage: meta?.language,
          context: snapshot,
          history: state.conversation.slice(-6).map(t => ({role: t.role, text: t.text})),
        }),
      }).catch(async err => {
        if (request.signal.aborted) throw err;
        await new Promise(resolve => setTimeout(resolve, 250));
        return fetch("/api/assistant", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          signal: request.signal,
          body: JSON.stringify({
            message: text,
            whisperLanguage: meta?.language,
            context: snapshot,
            history: state.conversation.slice(-6).map(t => ({role: t.role, text: t.text})),
          }),
        });
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof data.message === "string" ? data.message : "Assistant request failed.");
      }

      if (request.signal.aborted) return;
      const lang = AssistantLanguage.safeParse(data.language).success ? data.language as AssistantLanguage : detected;
      if (data.mode === "tools" && Array.isArray(data.toolCalls)) {
        const briefBudget = captured?.budget ?? state.draft?.budget;
        const calls = data.toolCalls
          .map((item: {name?: string; args?: unknown}) => validateToolCall(item?.name ?? "", item?.args))
          .filter((item: ParsedToolCall | null): item is ParsedToolCall => !!item)
          .map((call: ParsedToolCall) => call.name === "create_event" && briefBudget
            ? {...call, args: {...call.args, budget: briefBudget / 100}}
            : call);
        if (calls.length) {
          await executeAndReply(calls, lang);
          return;
        }
      }

      if (captured && !request.signal.aborted) {
        const call = validateToolCall("create_event", {});
        if (call) { await executeAndReply([call], lang); return; }
      }
      const replyText = typeof data.reply === "string" && data.reply.trim()
        ? data.reply.trim()
        : "Tell me what you want to plan or update.";
      appendEntry({role: "assistant", text: replyText, language: lang});
      setProcessingPhase("idle");
      speakMultilingual(replyText, lang);
    } catch (err) {
      if (!request.signal.aborted) {
        const rawMsg = err instanceof Error ? err.message : "Could not process your request.";
        const msg = /failed to fetch/i.test(rawMsg)
          ? "Could not reach the EventPilot assistant. Refresh or check your connection and try again."
          : rawMsg;
        setAssistantError(msg);
        appendEntry({role: "assistant", text: msg, language: detected});
      }
      setProcessingPhase("idle");
    } finally {
      if (assistantAbort.current === request) assistantAbort.current = null;
    }
  }, [appendEntry, executeAndReply, speakMultilingual, stopSpeaking]);

  const recording = useRecording((transcript, meta) => {
    // Echo guard: ignore transcripts while TTS is active or right after it finishes
    if (speakingRef.current || Date.now() < echoGuardUntil.current) return;
    void sendAssistantText(transcript, meta);
  }, {autoSubmitOnSilence: true, silenceMs: 1100, maxDurationMs: 20_000});

  const cancelActiveWork = useCallback(() => {
    stopSpeaking();
    recording.cancel();
    assistantAbort.current?.abort();
    plannerAbort.current?.abort();
    setProcessingPhase("idle");
    setAssistantError("");
  }, [recording, stopSpeaking]);

  function resetChat() {
    cancelActiveWork();
    latestRef.current.conversation = [];
    latestRef.current.pendingConfirmation = undefined;
    setConversation([]);
    setGuardrailSummary(undefined);
    setClarification(undefined);
    setPendingConfirmation(undefined);
  }

  const toggleFloatingVoice = useCallback(() => {
    stopSpeaking();
    setAssistantError("");
    if (recording.status === "recording") {
      recording.finish();
      return;
    }
    if (recording.status === "opening" || recording.status === "transcribing") {
      recording.cancel();
      return;
    }
    setAssistantOpen(true);
    void recording.start({autoSubmitOnSilence: true});
  }, [recording, stopSpeaking]);

  const undoLast = useCallback(async () => {
    const runtime = buildRuntime();
    const res = await executeToolCall({name: "undo_last_change", args: {steps: 1}}, "en", runtime);
    if (res.guardrailChecks?.length) {
      setGuardrailSummary({
        id: crypto.randomUUID(),
        purpose: TOOL_PURPOSE_LABELS.undo_last_change,
        status: res.guardrailChecks.some(c => c.status === "blocked")
          ? "blocked"
          : res.guardrailChecks.some(c => c.status === "warning")
            ? "warning"
            : "passed",
        checks: res.guardrailChecks,
        before: res.before,
        after: res.after,
      });
    }
    setClarification(undefined);
    appendEntry({
      role: "assistant",
      text: res.reply,
      language: "en",
      tools: [{
        id: crypto.randomUUID(),
        toolName: "undo_last_change",
        purpose: TOOL_PURPOSE_LABELS.undo_last_change,
        status: res.status,
        steps: res.steps,
        before: res.before,
        after: res.after,
        guardrailChecks: res.guardrailChecks,
        clarificationChoices: res.clarificationChoices,
        clarificationField: res.clarificationField,
      }],
    });
  }, [appendEntry, buildRuntime]);

  const resolvePending = useCallback(async (decision: "confirm" | "cancel") => {
    await executeAndReply([{name: "confirm_pending_action", args: {decision}}], "en");
  }, [executeAndReply]);

  // Global keyboard shortcut: Alt+V or Ctrl+Shift+Space activates/toggles floating voice input
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.altKey && event.key.toLowerCase() === "v") || (event.ctrlKey && event.shiftKey && event.code === "Space")) {
        event.preventDefault();
        toggleFloatingVoice();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleFloatingVoice]);

  const assistantState: AssistantUiState =
    recording.status === "opening" ? "opening" :
    recording.status === "recording" ? "listening" :
    recording.status === "transcribing" ? "transcribing" :
    processingPhase !== "idle" ? processingPhase :
    pendingConfirmation ? "awaiting-confirmation" :
    (assistantError || recording.error) ? "error" : "idle";

  const value: AssistantContextValue = {
    eventsStore,
    currentEvent,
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
    highlight,
    triggerHighlight,
    runMultiAgentPlan,
    cancelActiveWork,
    assistantState,
    assistantOpen,
    setAssistantOpen,
    conversation,
    resetChat,
    recording,
    autoNavigate,
    setAutoNavigate,
    muted,
    setMuted: next => {
      setMuted(next);
      if (next) stopSpeaking();
    },
    pendingConfirmation,
    guardrailChecks: guardrailSummary?.checks ?? [],
    guardrailSummary,
    dismissGuardrailChecks: () => setGuardrailSummary(undefined),
    clarification,
    clearClarification: () => setClarification(undefined),
    undoStack,
    assistantError: assistantError || recording.error,
    sendAssistantText,
    toggleFloatingVoice,
    undoLast,
    resolvePending,
  };

  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}
