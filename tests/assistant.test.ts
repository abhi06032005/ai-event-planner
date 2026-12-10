import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSystemInstruction } from "../lib/assistant/engine";
import { executeToolCall, type ExecutorRuntime, type UndoEntry } from "../lib/assistant/executor";
import { detectLanguageFromInput, pickVoiceForLanguage } from "../lib/assistant/language";
import { validateToolCall } from "../lib/assistant/tools";
import { runPlanner } from "../lib/orchestration/planner";
import type { PartialSectionUpdate, Plan, Replan, Requirements } from "../lib/schemas/plan";
import type { LocalEvent } from "../lib/storage/events";
import { transcribeWithGroq, VoiceServiceError } from "../lib/voice/groq";
import { spokenBudgetAnswer, starterDetails } from "../lib/voice/interpret";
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

describe("Strict Guardrails, Bounds Checks & Direct Clarifications", () => {
  it("asks concise direct clarifying questions with quick-pick choices across missing intake fields", async () => {
    const {runtime, getState} = createHarness();
    const step1 = await executeToolCall({name: "create_event", args: {type: "Birthday"}}, "en", runtime);
    expect(step1.ok).toBe(true);
    expect(step1.clarificationField).toBe("date");
    expect(step1.clarificationChoices).toEqual(["Tomorrow", "Next weekend", "Next week"]);
    expect(step1.reply).toMatch(/\?$/);

    const step2 = await executeToolCall({name: "create_event", args: {date: "tomorrow"}}, "en", runtime);
    expect(step2.ok).toBe(true);
    expect(step2.clarificationField).toBe("guests");
    expect(step2.clarificationChoices).toContain("100 guests");
    expect(step2.guardrailChecks).toContainEqual(expect.objectContaining({id: "event-date", status: "passed"}));

    const step3 = await executeToolCall({name: "create_event", args: {guests: 100}}, "en", runtime);
    expect(step3.ok).toBe(true);
    expect(step3.clarificationField).toBe("budget");
    expect(step3.clarificationChoices).toContain("₹50,000");
    expect(step3.guardrailChecks).toContainEqual(expect.objectContaining({id: "guest-bounds", status: "passed"}));
    expect(getState().draft?.type).toBe("Birthday");

    // Ambiguous target returns clickable choices
    const evt1 = multiCategoryEvent();
    const evt2 = {...multiCategoryEvent(), id: "evt-2", name: "Garden Birthday Night"};
    const {runtime: multiRt} = createHarness(evt1);
    multiRt.saveEvent(evt2);
    const ambiguousNav = await executeToolCall({name: "navigate_to_page", args: {target: "overview", eventName: "Garden"}}, "en", multiRt);
    expect(ambiguousNav.ok).toBe(false);
    expect(ambiguousNav.clarificationChoices).toEqual(["Garden Birthday Night", "Garden Birthday"]);
  });

  it("blocks past dates, invalid calendar dates, >100k guests, and negative/zero budgets cleanly", async () => {
    const {runtime, getState} = createHarness();
    const past = await executeToolCall({name: "create_event", args: {type: "Birthday", date: "2020-01-01"}}, "en", runtime);
    expect(past.ok).toBe(false);
    expect(past.clarificationField).toBe("date");
    expect(past.guardrailChecks).toContainEqual(expect.objectContaining({id: "event-date", status: "blocked"}));
    expect(getState().draft?.date).toBeUndefined();

    const invalidDate = await executeToolCall({name: "create_event", args: {type: "Birthday", date: "2029-02-30"}}, "en", runtime);
    expect(invalidDate.ok).toBe(false);
    expect(invalidDate.guardrailChecks).toContainEqual(expect.objectContaining({id: "event-date", status: "blocked"}));

    const tooManyGuests = await executeToolCall({name: "create_event", args: {type: "Conference", guests: 100_001}}, "en", runtime);
    expect(tooManyGuests.ok).toBe(false);
    expect(tooManyGuests.clarificationField).toBe("guests");
    expect(tooManyGuests.guardrailChecks).toContainEqual(expect.objectContaining({id: "guest-bounds", status: "blocked"}));

    const zeroBudget = await executeToolCall({name: "create_event", args: {type: "Birthday", date: "2029-06-15", guests: 50, budget: 0}}, "en", runtime);
    expect(zeroBudget.ok).toBe(false);
    expect(zeroBudget.clarificationField).toBe("budget");
    expect(zeroBudget.guardrailChecks).toContainEqual(expect.objectContaining({id: "budget-bounds", status: "blocked"}));
  });

  it("blocks impossible budget reallocations, zero total budget, and past task deadlines", async () => {
    const {runtime} = createHarness(multiCategoryEvent());
    const impossibleTransfer = await executeToolCall({
      name: "redistribute_budget",
      args: {fromCategory: "decoration", toCategory: "food", amount: 20_000},
    }, "en", runtime);
    expect(impossibleTransfer.ok).toBe(false);
    expect(impossibleTransfer.guardrailChecks).toContainEqual(expect.objectContaining({id: "category-funds", status: "blocked"}));

    const overReserve = await executeToolCall({
      name: "update_budget",
      args: {mode: "increase", categoryName: "food", amount: 25_000},
    }, "en", runtime);
    expect(overReserve.ok).toBe(false);
    expect(overReserve.guardrailChecks).toContainEqual(expect.objectContaining({id: "budget-balance", status: "blocked"}));

    const zeroTotal = await executeToolCall({
      name: "update_budget",
      args: {mode: "set", amount: 0},
    }, "en", runtime);
    expect(zeroTotal.ok).toBe(false);
    expect(zeroTotal.guardrailChecks).toContainEqual(expect.objectContaining({id: "total-budget-bounds", status: "blocked"}));

    const pastTask = await executeToolCall({
      name: "add_task",
      args: {title: "Book DJ", deadline: "2020-01-01"},
    }, "en", runtime);
    expect(pastTask.ok).toBe(false);
    expect(pastTask.guardrailChecks).toContainEqual(expect.objectContaining({id: "task-deadline", status: "blocked"}));
  });

  it("enforces locked and completed protection plus schedule overlap & time guardrails", async () => {
    const event = multiCategoryEvent();
    event.plan.schedule.items[0].locked = true;
    event.plan.checklist.items[0].locked = true;
    const {runtime, getState} = createHarness(event);

    const lockedTaskDelete = await executeToolCall({name: "delete_task", args: {taskTitle: "confirm menu"}}, "en", runtime);
    expect(lockedTaskDelete.ok).toBe(false);
    expect(lockedTaskDelete.guardrailChecks).toContainEqual(expect.objectContaining({id: "locked-protection", status: "blocked"}));

    const lockedScheduleEdit = await executeToolCall({
      name: "update_schedule",
      args: {action: "update", title: "Room setup", start: "09:30", end: "10:30"},
    }, "en", runtime);
    expect(lockedScheduleEdit.ok).toBe(false);
    expect(lockedScheduleEdit.guardrailChecks).toContainEqual(expect.objectContaining({id: "locked-protection", status: "blocked"}));

    const missingTimes = await executeToolCall({name: "update_schedule", args: {action: "add", title: "Keynote"}}, "en", runtime);
    expect(missingTimes.ok).toBe(false);
    expect(missingTimes.guardrailChecks).toContainEqual(expect.objectContaining({id: "schedule-time-required", status: "blocked"}));

    const badOrder = await executeToolCall({
      name: "update_schedule",
      args: {action: "add", title: "Keynote", start: "15:00", end: "14:00"},
    }, "en", runtime);
    expect(badOrder.ok).toBe(false);
    expect(badOrder.guardrailChecks).toContainEqual(expect.objectContaining({id: "schedule-time-order", status: "blocked"}));

    const lockedOverlap = await executeToolCall({
      name: "update_schedule",
      args: {action: "add", title: "Soundcheck", start: "10:15", end: "10:45", resource: "Ballroom"},
    }, "en", runtime);
    expect(lockedOverlap.ok).toBe(false);
    expect(lockedOverlap.guardrailChecks).toContainEqual(expect.objectContaining({id: "schedule-overlap", status: "blocked"}));

    // Overlapping an unlocked activity triggers soft confirmation with Before/After impact
    const unlockedOverlap = await executeToolCall({
      name: "update_schedule",
      args: {action: "add", title: "Photo session", start: "11:15", end: "11:45", resource: "Ballroom"},
    }, "en", runtime);
    expect(unlockedOverlap.ok).toBe(true);
    expect(unlockedOverlap.awaitingConfirmation).toBe(true);
    expect(unlockedOverlap.clarificationField).toBe("confirm");
    expect(unlockedOverlap.before).toBe("Not scheduled");
    expect(unlockedOverlap.after).toContain("11:15–11:45");
    expect(unlockedOverlap.guardrailChecks).toContainEqual(expect.objectContaining({status: "warning"}));
    expect(getState().pendingConfirmation?.guardrailChecks?.length).toBeGreaterThan(0);

    await executeToolCall({name: "confirm_pending_action", args: {decision: "cancel"}}, "en", runtime);
    expect(getState().activeEvent!.plan.schedule.items).toHaveLength(2);
  });

  it("gates unrealistic per-guest spend, reserve depletion, and expense-floor replans behind confirmation", async () => {
    const {runtime: newRuntime, getState: getNewState} = createHarness();
    const lowPerGuest = await executeToolCall({
      name: "create_event",
      args: {type: "Birthday", date: "2029-06-15", guests: 500, budget: 5000, currency: "INR"},
    }, "en", newRuntime);
    expect(lowPerGuest.ok).toBe(true);
    expect(lowPerGuest.awaitingConfirmation).toBe(true);
    expect(lowPerGuest.clarificationField).toBe("confirm");
    expect(lowPerGuest.clarificationChoices).toEqual(["Confirm changes", "Cancel"]);
    expect(lowPerGuest.guardrailChecks).toContainEqual(expect.objectContaining({id: "per-guest-spend", status: "warning"}));
    expect(getNewState().activeEvent).toBeUndefined();

    const confirmedCreate = await executeToolCall({name: "confirm_pending_action", args: {decision: "confirm"}}, "en", newRuntime);
    expect(confirmedCreate.ok).toBe(true);
    expect(getNewState().activeEvent).toBeDefined();

    const event = multiCategoryEvent();
    event.expenses = [{id: "exp-1", name: "Venue deposit", categoryId: "food", amount: 3_000_000, date: today}];
    const {runtime} = createHarness(event);

    const depleteReserve = await executeToolCall({
      name: "redistribute_budget",
      args: {fromCategory: "reserve", toCategory: "food", amount: 10_000},
    }, "en", runtime);
    expect(depleteReserve.awaitingConfirmation).toBe(true);
    expect(depleteReserve.guardrailChecks).toContainEqual(expect.objectContaining({id: "category-depletion", status: "warning"}));
    await executeToolCall({name: "confirm_pending_action", args: {decision: "cancel"}}, "en", runtime);

    const belowSpentReplan = await executeToolCall({
      name: "replan_event",
      args: {budget: 20_000, request: "Cut total budget to 20000"},
    }, "en", runtime);
    expect(belowSpentReplan.awaitingConfirmation).toBe(true);
    expect(belowSpentReplan.guardrailChecks).toContainEqual(expect.objectContaining({id: "expense-floor", status: "warning"}));

    const conflicts = await executeToolCall({name: "detect_conflicts", args: {scope: "all"}}, "en", runtime);
    expect(conflicts.guardrailChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({id: "budget-balance", status: "warning"}),
      expect.objectContaining({id: "schedule-overlap", status: "passed"}),
    ]));
  });

  it("keeps a large budget increase pending until the user gives a specific ceiling", async () => {
    const event = multiCategoryEvent();
    event.plan.requirements.budget = 2_000_000;
    const {runtime, getState} = createHarness(event);
    const replan = vi.spyOn(runtime, "runReplan");
    const proposed = validateToolCall("replan_event", {budget: 50000, request: "Raise the budget", confirmed: true});
    expect(proposed).not.toBeNull();
    if (!proposed) throw new Error("Expected a valid budget request");
    const review = await executeToolCall(proposed, "en", runtime);
    expect(review.reply).toContain("Your budget is ₹20,000");
    expect(getState().pendingConfirmation?.budgetReview?.proposedBudget).toBe(5_000_000);
    await executeToolCall({name: "confirm_pending_action", args: {decision: "confirm"}}, "en", runtime);
    await executeToolCall({name: "confirm_pending_action", args: {decision: "confirm", budget: 60_000}}, "en", runtime);
    expect(replan).not.toHaveBeenCalled();
    const budget = spokenBudgetAnswer("make it twenty two thousand") / 100;
    await executeToolCall({name: "confirm_pending_action", args: {decision: "confirm", budget}}, "en", runtime);
    expect(replan).toHaveBeenCalledOnce();
    expect(replan.mock.calls[0][0].changes.budget).toBe(2_200_000);
    expect(getState().activeEvent?.plan.requirements.budget).toBe(2_000_000);
    expect(getState().pendingConfirmation).toBeUndefined();
    expect(starterDetails("Plan a birthday for 40 guests with a 20k budget").budget).toBe(2_000_000);
    expect(spokenBudgetAnswer("२२ हजार रुपये")).toBe(2_200_000);
  });

  it("tightens engine system instructions to forbid guessing constraints and enforce 1-sentence clarifications", () => {
    const prompt = buildSystemInstruction({
      currentPath: "/",
      currentScreen: "new",
      activeTab: "Overview",
      today,
      hasPendingConfirmation: false,
      hasActiveProposal: false,
      savedEvents: [],
    }, "en");
    expect(prompt).toContain("NEVER guess, invent, or assume unspecified constraints");
    expect(prompt).toContain("at most one concise sentence");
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
