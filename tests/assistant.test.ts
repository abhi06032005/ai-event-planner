import { afterEach, describe, expect, it, vi } from "vitest";
import { executeToolCall, type ExecutorRuntime, type UndoEntry } from "../lib/assistant/executor";
import { detectLanguageFromInput, pickVoiceForLanguage } from "../lib/assistant/language";
import { validateToolCall } from "../lib/assistant/tools";
import { runPlanner } from "../lib/orchestration/planner";
import type { PartialSectionUpdate, Plan, Replan, Requirements } from "../lib/schemas/plan";
import type { LocalEvent } from "../lib/storage/events";
import { transcribeWithGroq, VoiceServiceError } from "../lib/voice/groq";
import { birthday, delegation, fixture, today } from "./fixtures";

function multiCategoryEvent(): LocalEvent {
  const base = fixture({...birthday, budget: 5_000_000});
  base.budget = {
    categories: [
      {id: "food", name: "Food & Catering", total: 2_500_000, contingency: false, items: [{id: "f1", name: "Main catering", cost: 2_500_000}]},
      {id: "decor", name: "Decoration", total: 1_500_000, contingency: false, items: [{id: "d1", name: "Floral & lights", cost: 1_500_000}]},
      {id: "reserve", name: "Reserve", total: 1_000_000, contingency: true, items: [{id: "r1", name: "Contingency", cost: 1_000_000}]},
    ],
  };
  return {id: "evt-1", name: "Garden Birthday", plan: base, expenses: [], versions: [], activity: []};
}

function createHarness(initial?: LocalEvent) {
  let activeEvent = initial;
  const events = initial ? [initial] : [];
  const undoStack: UndoEntry[] = [];
  let tab: ExecutorRuntime["activeTab"] = "Overview";
  let screen: "new" | "events" | "dashboard" | "example" = initial ? "dashboard" : "new";
  let draft: Partial<Requirements> | undefined;
  let pendingConfirmation: ExecutorRuntime["pendingConfirmation"];
  let lastModifiedCategory: string | undefined;
  const highlights: string[] = [];
  const routes: string[] = [];

  const runtime: ExecutorRuntime = {
    get events() { return events; },
    get activeEvent() { return activeEvent; },
    get draft() { return draft; },
    get currentScreen() { return screen; },
    get activeTab() { return tab; },
    autoNavigate: true,
    get lastModifiedCategory() { return lastModifiedCategory; },
    get pendingConfirmation() { return pendingConfirmation; },
    hasActiveProposal: false,
    setDraft: next => { draft = next; },
    setScreen: next => { screen = next; },
    setTab: next => { tab = next; },
    selectEvent: id => { activeEvent = events.find(e => e.id === id); },
    saveEvent: evt => {
      activeEvent = evt;
      const idx = events.findIndex(e => e.id === evt.id);
      if (idx >= 0) events[idx] = evt;
      else events.unshift(evt);
    },
    navigateRoute: path => { routes.push(path); },
    triggerHighlight: id => { highlights.push(id); },
    pushUndo: entry => { undoStack.push(entry); },
    popUndo: steps => {
      const target = undoStack[undoStack.length - Math.min(steps, undoStack.length)];
      undoStack.splice(Math.max(0, undoStack.length - steps), steps);
      return target;
    },
    setPendingConfirmation: next => { pendingConfirmation = next; },
    resolveProposal: async () => false,
    generatePlan: async req => {
      const plan = fixture(req);
      const created: LocalEvent = {id: "evt-new", name: req.name || req.type, plan, expenses: [], versions: [], activity: []};
      events.unshift(created);
      activeEvent = created;
      return plan;
    },
    runReplan: async (req: Replan) => fixture({...req.previous.requirements, ...req.changes}),
    setLastModified: (_sec, cat) => { lastModifiedCategory = cat; },
  };
  return {
    runtime,
    getState: () => ({activeEvent, events, undoStack, tab, screen, draft, pendingConfirmation, highlights, routes}),
  };
}

describe("Groq Whisper STT & Multilingual Language Support", () => {
  afterEach(() => vi.restoreAllMocks());

  it("omits language parameter so Whisper auto-detects English, Hindi, and Hinglish", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({text: "Food ka budget 5000 badhao", language: "Hindi", duration: 2.4}), {status: 200}),
    );
    const result = await transcribeWithGroq({
      audio: new Uint8Array([1, 2, 3, 4]),
      mimeType: "audio/webm",
      apiKey: "test-groq-key",
      signal: new AbortController().signal,
    });
    expect(result).toEqual({transcript: "Food ka budget 5000 badhao", language: "Hindi"});
    const body = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(body.get("model")).toBe("whisper-large-v3-turbo");
    expect(body.get("language")).toBeNull();
  });

  it("handles Groq 429 rate limits and 401 auth errors cleanly", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({error: {message: "Rate limit reached"}}), {status: 429, headers: {"Retry-After": "12"}}),
    );
    await expect(transcribeWithGroq({
      audio: new Uint8Array([1, 2, 3]),
      mimeType: "audio/webm",
      apiKey: "test-key",
      signal: new AbortController().signal,
    })).rejects.toMatchObject({status: 429});

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", {status: 401}));
    await expect(transcribeWithGroq({
      audio: new Uint8Array([1, 2, 3]),
      mimeType: "audio/wav",
      apiKey: "bad-key",
      signal: new AbortController().signal,
    })).rejects.toBeInstanceOf(VoiceServiceError);
  });

  it("detects Hindi, Hinglish, Marathi, Kannada, and English and picks matching TTS voices", () => {
    expect(detectLanguageFromInput("कल का जन्मदिन प्लान करो")).toBe("hi");
    expect(detectLanguageFromInput("Food ka budget 5000 badhao aur decoration kam karo")).toBe("hinglish");
    expect(detectLanguageFromInput("पाहुणे आणि बजेट तपासा आहे", "Marathi")).toBe("mr");
    expect(detectLanguageFromInput("ಬಜೆಟ್ ತೋರಿಸಿ")).toBe("kn");
    expect(detectLanguageFromInput("Show pending tasks")).toBe("en");

    const voices = [{lang: "en-US"}, {lang: "hi-IN"}, {lang: "en-IN"}] as unknown as SpeechSynthesisVoice[];
    expect(pickVoiceForLanguage(voices, "hi")?.lang).toBe("hi-IN");
    expect(pickVoiceForLanguage(voices, "hinglish")?.lang).toBe("en-IN");
  });
});

describe("V2 Structured AI Tool Execution & Undo", () => {
  it("validates structured tool schemas and rejects invalid payloads", () => {
    expect(validateToolCall("redistribute_budget", {fromCategory: "Decoration", toCategory: "Food", amount: 5000})).not.toBeNull();
    expect(validateToolCall("redistribute_budget", {fromCategory: "Decoration", toCategory: "Food", amount: -10})).toBeNull();
    expect(validateToolCall("unknown_tool", {})).toBeNull();
  });

  it("creates a full event from Hindi voice input", async () => {
    const {runtime, getState} = createHarness();
    const res = await executeToolCall({
      name: "create_event",
      args: {type: "Birthday", date: "2029-06-15", guests: 100, budget: 50000, currency: "INR", name: "जन्मदिन पार्टी"},
    }, "hi", runtime);
    expect(res.ok).toBe(true);
    expect(getState().activeEvent?.name).toBe("जन्मदिन पार्टी");
    expect(res.reply).toContain("100");
  });

  it("executes Hinglish budget redistribution, updates totals, highlights category, and supports undo", async () => {
    const {runtime, getState} = createHarness(multiCategoryEvent());
    const res = await executeToolCall({
      name: "redistribute_budget",
      args: {fromCategory: "decoration", toCategory: "food", amount: 5000},
    }, "hinglish", runtime);

    expect(res.ok).toBe(true);
    expect(getState().tab).toBe("Budget");
    expect(getState().highlights).toContain("budget-cat-food");
    const food = getState().activeEvent!.plan.budget.categories.find(c => c.id === "food")!;
    const decor = getState().activeEvent!.plan.budget.categories.find(c => c.id === "decor")!;
    expect(food.total).toBe(3_000_000);
    expect(decor.total).toBe(1_000_000);
    expect(res.before).toContain("25,000");
    expect(res.after).toContain("30,000");

    const undo = await executeToolCall({name: "undo_last_change", args: {steps: 1}}, "en", runtime);
    expect(undo.ok).toBe(true);
    expect(getState().activeEvent!.plan.budget.categories.find(c => c.id === "food")!.total).toBe(2_500_000);
  });

  it("completes checklist tasks, detects budget violations, and requires confirmation before deleting tasks", async () => {
    const {runtime, getState} = createHarness(multiCategoryEvent());
    const complete = await executeToolCall({
      name: "complete_task",
      args: {taskTitle: "confirm menu", completed: true},
    }, "en", runtime);
    expect(complete.ok).toBe(true);
    expect(getState().activeEvent!.plan.checklist.items[0].completed).toBe(true);

    const overExpense = await executeToolCall({
      name: "add_expense",
      args: {name: "Luxury Venue Advance", amount: 60000, categoryName: "food"},
    }, "en", runtime);
    expect(overExpense.ok).toBe(true);
    expect(overExpense.reply).toContain("over your budget");

    const conflicts = await executeToolCall({name: "detect_conflicts", args: {scope: "all"}}, "en", runtime);
    expect(conflicts.reply).toContain("exceeds total budget");

    const askDelete = await executeToolCall({name: "delete_task", args: {taskTitle: "confirm menu"}}, "en", runtime);
    expect(askDelete.awaitingConfirmation).toBe(true);
    expect(getState().activeEvent!.plan.checklist.items).toHaveLength(1);

    const confirmed = await executeToolCall({name: "confirm_pending_action", args: {decision: "confirm"}}, "en", runtime);
    expect(confirmed.ok).toBe(true);
    expect(getState().activeEvent!.plan.checklist.items).toHaveLength(0);
  });
});

describe("Phase 5 Multi-Agent Partial Streaming", () => {
  it("emits partial brief, budget, schedule, checklist, and audit updates before final plan returns", async () => {
    const base = fixture();
    const partials: PartialSectionUpdate[] = [];
    const model = async (system: string, _input: unknown, schema: {parse: (x: unknown) => unknown}) => {
      if (system.includes("Delegate exactly one task")) return schema.parse(delegation());
      if (system.includes("Estimate costs")) return schema.parse(base.budget);
      if (system.includes("day-of timeline")) return schema.parse(base.schedule);
      if (system.includes("pre-event preparation")) return schema.parse(base.checklist);
      return schema.parse({approved: true, issues: [], recommendations: []});
    };
    const plan: Plan = await runPlanner(
      model as never,
      {requirements: birthday, today},
      () => undefined,
      new AbortController().signal,
      partial => partials.push(partial),
    );
    expect(plan.status).toBe("approved");
    expect(partials.map(p => p.section)).toEqual(expect.arrayContaining(["brief", "budget", "schedule", "checklist", "audit"]));
  });
});
