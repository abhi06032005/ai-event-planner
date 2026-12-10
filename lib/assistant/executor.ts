import type { Tab } from "../../components/dashboard/dashboard";
import { sayInLanguage } from "./language";
import type { AssistantLanguage, ParsedToolCall, ToolName } from "./tools";
import {
  ChecklistItem,
  EventRequirements,
  Expense,
  ScheduleItem,
  validRequirements,
  type Plan,
  type Replan,
  type Requirements,
} from "../schemas/plan";
import { exportEvent, replacePlan, type LocalEvent } from "../storage/events";
import { localDate, money } from "../utils/format";
import {
  evaluatePerGuestSpend,
  isValidCalendarDate,
  MAX_BUDGET_MAJOR,
  MAX_BUDGET_MINOR,
  MAX_GUESTS,
  validatePlan,
} from "../validation/plan";
import { spokenDate, spokenTime } from "../voice/interpret";

export type ToolStepStatus = "running" | "completed" | "failed" | "awaiting-confirmation";

export type GuardrailCheckStatus = "passed" | "warning" | "blocked";

export type GuardrailCheck = {
  id: string;
  label: string;
  status: GuardrailCheckStatus;
  detail: string;
};

export type ClarificationField = "type" | "date" | "guests" | "budget" | "confirm";

export type ToolExecutionRecord = {
  id: string;
  toolName: ToolName;
  purpose: string;
  status: ToolStepStatus;
  steps: string[];
  before?: string;
  after?: string;
  highlightId?: string;
  guardrailChecks?: GuardrailCheck[];
  clarificationChoices?: string[];
  clarificationField?: ClarificationField;
};

export type UndoEntry = {
  label: string;
  previousEvent: LocalEvent;
  previousTab: Tab;
  section?: string;
  category?: string;
};

export type PendingConfirmation = {
  message: string;
  toolCall: ParsedToolCall;
  before?: string;
  after?: string;
  guardrailChecks?: GuardrailCheck[];
  clarificationChoices?: string[];
  clarificationField?: ClarificationField;
  budgetReview?: {eventId: string; currentBudget: number; proposedBudget: number};
};

export type ExecutorRuntime = {
  events: LocalEvent[];
  activeEvent?: LocalEvent;
  draft?: Partial<Requirements>;
  currentScreen: "new" | "events" | "dashboard" | "example";
  activeTab: Tab;
  autoNavigate: boolean;
  lastModifiedCategory?: string;
  pendingConfirmation?: PendingConfirmation;
  hasActiveProposal: boolean;
  setDraft: (draft?: Partial<Requirements>) => void;
  setScreen: (screen: "new" | "events") => void;
  setTab: (tab: Tab) => void;
  selectEvent: (id?: string) => void;
  saveEvent: (event: LocalEvent) => void;
  navigateRoute: (path: "/" | "/example") => void;
  triggerHighlight: (highlightId: string) => void;
  pushUndo: (entry: UndoEntry) => void;
  popUndo: (steps: number) => UndoEntry | undefined;
  setPendingConfirmation: (pending?: PendingConfirmation) => void;
  resolveProposal: (decision: "confirm" | "cancel") => Promise<boolean>;
  generatePlan: (requirements: Requirements) => Promise<Plan | undefined>;
  runReplan: (request: Replan) => Promise<Plan | undefined>;
  setLastModified: (section?: string, category?: string) => void;
};

export type ToolExecutionResult = {
  ok: boolean;
  status: ToolStepStatus;
  reply: string;
  steps: string[];
  before?: string;
  after?: string;
  highlightId?: string;
  awaitingConfirmation?: boolean;
  guardrailChecks?: GuardrailCheck[];
  clarificationChoices?: string[];
  clarificationField?: ClarificationField;
};

const norm = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

const categoryAliases: Record<string, string[]> = {
  food: ["food", "catering", "meal", "lunch", "dinner", "breakfast", "refreshments", "snacks", "beverages"],
  catering: ["catering", "food", "meal", "lunch", "dinner", "snacks", "beverages"],
  decoration: ["decoration", "decorations", "decor", "floral", "flowers", "stage", "lighting", "theme", "ambiance"],
  decor: ["decor", "decoration", "decorations", "floral", "lighting", "stage"],
  venue: ["venue", "hall", "space", "rental", "location"],
  entertainment: ["entertainment", "music", "dj", "band", "sound", "av", "audio"],
  photography: ["photography", "photo", "video", "videography", "camera"],
  reserve: ["reserve", "contingency", "buffer", "uncommitted", "misc", "miscellaneous"],
  prizes: ["prizes", "prize", "awards", "swags", "merch"],
};

function findMatchingCategories(categories: Plan["budget"]["categories"], query: string) {
  const q = norm(query);
  if (!q) return [];
  const exact = categories.filter(cat => norm(cat.name) === q);
  if (exact.length) return exact;
  const direct = categories.filter(cat => norm(cat.name).includes(q) || q.includes(norm(cat.name)));
  if (direct.length) return direct;
  const synonyms = new Set<string>([q]);
  for (const [key, list] of Object.entries(categoryAliases)) {
    if (q.includes(key) || list.some(word => q.includes(word))) {
      for (const word of list) synonyms.add(word);
    }
  }
  return categories.filter(cat => {
    const name = norm(cat.name);
    return [...synonyms].some(word => name.includes(word));
  });
}

function findMatchingItems<T extends {id: string; title: string}>(items: T[], query: string) {
  const q = norm(query);
  if (!q) return [];
  const exact = items.filter(item => norm(item.title) === q);
  if (exact.length) return exact;
  return items.filter(item => norm(item.title).includes(q) || q.includes(norm(item.title)));
}

function rebalanceCategoryItems(category: Plan["budget"]["categories"][number], targetTotal: number) {
  const safeTotal = Math.max(0, Math.round(targetTotal));
  if (!category.items.length) {
    return {...category, total: safeTotal, items: [{id: `${category.id}-main`, name: category.name, cost: safeTotal}]};
  }
  const currentSum = category.items.reduce((sum, item) => sum + item.cost, 0);
  if (currentSum <= 0) {
    const items = category.items.map((item, idx) => ({...item, cost: idx === 0 ? safeTotal : 0}));
    return {...category, total: safeTotal, items};
  }
  let allocated = 0;
  const items = category.items.map((item, idx) => {
    if (idx === category.items.length - 1) {
      return {...item, cost: Math.max(0, safeTotal - allocated)};
    }
    const share = Math.round((item.cost / currentSum) * safeTotal);
    const bounded = Math.min(safeTotal - allocated, Math.max(0, share));
    allocated += bounded;
    return {...item, cost: bounded};
  });
  return {...category, total: safeTotal, items};
}

function maybeNavigate(rt: ExecutorRuntime, tab?: Tab, screen?: "new" | "events") {
  if (!rt.autoNavigate) return false;
  if (rt.currentScreen === "example") rt.navigateRoute("/");
  if (screen) {
    rt.selectEvent(undefined);
    rt.setScreen(screen);
  }
  if (tab) rt.setTab(tab);
  return true;
}

function addDaysIso(baseIso: string, days: number): string {
  return new Date(Date.parse(baseIso) + days * 86_400_000).toISOString().slice(0, 10);
}

function resolveDateInput(raw: string | undefined, fallback: string, today = localDate()) {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return isValidCalendarDate(trimmed) ? trimmed : "";
  const lower = trimmed.toLowerCase();
  if (lower === "aaj") return today;
  if (lower === "kal") return addDaysIso(today, 1);
  if (lower === "parso") return addDaysIso(today, 2);
  if (lower === "in 2 weeks") return addDaysIso(today, 14);
  if (lower === "next weekend" || lower === "this weekend") {
    const day = new Date(`${today}T00:00:00Z`).getUTCDay();
    const daysToSaturday = (6 - day + 7) % 7 || 7;
    return addDaysIso(today, daysToSaturday);
  }
  return spokenDate(trimmed, today) || fallback;
}

function resolveTimeInput(raw: string | undefined, fallback: string) {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    const hh = Number(trimmed.slice(11, 13));
    const mm = Number(trimmed.slice(14, 16));
    return hh <= 23 && mm <= 59 ? trimmed.slice(11) : "";
  }
  if (/^\d{2}:\d{2}$/.test(trimmed)) {
    const [hh, mm] = trimmed.split(":").map(Number);
    return hh <= 23 && mm <= 59 ? trimmed : "";
  }
  return spokenTime(trimmed) || fallback;
}

function quickChoicesForField(field: ClarificationField, currency = "INR"): string[] {
  switch (field) {
    case "type":
      return ["Birthday", "Wedding", "Corporate event", "Conference", "Hackathon"];
    case "date":
      return ["Tomorrow", "Next weekend", "Next week"];
    case "guests":
      return ["25 guests", "50 guests", "100 guests", "200 guests"];
    case "budget": {
      const amounts = currency === "INR" ? [10_000, 25_000, 50_000, 100_000] : [500, 1_500, 3_000, 5_000];
      return amounts.map(amt => money(amt * 100, currency));
    }
    case "confirm":
      return ["Confirm changes", "Cancel"];
  }
}

function blockedResult(params: {
  steps: string[];
  reply: string;
  guardrailChecks: GuardrailCheck[];
  clarificationField?: ClarificationField;
  clarificationChoices?: string[];
  before?: string;
  after?: string;
  highlightId?: string;
}): ToolExecutionResult {
  return {
    ok: false,
    status: "failed",
    steps: params.steps,
    reply: params.reply,
    guardrailChecks: params.guardrailChecks,
    clarificationField: params.clarificationField,
    clarificationChoices: params.clarificationChoices,
    before: params.before,
    after: params.after,
    highlightId: params.highlightId,
  };
}

function requestConfirmation(params: {
  rt: ExecutorRuntime;
  call: ParsedToolCall;
  prompt: string;
  steps: string[];
  guardrailChecks: GuardrailCheck[];
  before?: string;
  after?: string;
  highlightId?: string;
}): ToolExecutionResult {
  const choices = quickChoicesForField("confirm");
  params.rt.setPendingConfirmation({
    message: params.prompt,
    toolCall: params.call,
    before: params.before,
    after: params.after,
    guardrailChecks: params.guardrailChecks,
    clarificationChoices: choices,
    clarificationField: "confirm",
  });
  params.steps.push("Awaiting user confirmation after guardrail check");
  return {
    ok: true,
    status: "awaiting-confirmation",
    awaitingConfirmation: true,
    steps: params.steps,
    before: params.before,
    after: params.after,
    highlightId: params.highlightId,
    guardrailChecks: params.guardrailChecks,
    clarificationChoices: choices,
    clarificationField: "confirm",
    reply: params.prompt,
  };
}

type BoundsViolation = {
  field?: ClarificationField;
  check: GuardrailCheck;
  reply: string;
};

function validateEventInputBounds(params: {
  rawDate?: string;
  resolvedDate?: string;
  guests?: number;
  budgetMajor?: number;
  rawStart?: string;
  resolvedStart?: string;
  rawEnd?: string;
  resolvedEnd?: string;
  currency: string;
  today: string;
}): {checks: GuardrailCheck[]; violation?: BoundsViolation} {
  const checks: GuardrailCheck[] = [];

  if (params.rawDate !== undefined && params.rawDate.trim() !== "") {
    if (!params.resolvedDate || !isValidCalendarDate(params.resolvedDate)) {
      const check: GuardrailCheck = {
        id: "event-date",
        label: "Event date validity",
        status: "blocked",
        detail: `"${params.rawDate}" is not a valid calendar date.`,
      };
      return {checks: [check], violation: {field: "date", check, reply: `Invalid date "${params.rawDate}". Choose today or a valid future date.`}};
    }
    if (params.resolvedDate < params.today) {
      const check: GuardrailCheck = {
        id: "event-date",
        label: "Event date validity",
        status: "blocked",
        detail: `Date ${params.resolvedDate} is in the past (today is ${params.today}).`,
      };
      return {checks: [check], violation: {field: "date", check, reply: `Event date ${params.resolvedDate} is in the past; choose ${params.today} or later.`}};
    }
    checks.push({id: "event-date", label: "Event date validity", status: "passed", detail: `${params.resolvedDate} is a valid future date.`});
  } else if (params.resolvedDate) {
    if (params.resolvedDate < params.today) {
      const check: GuardrailCheck = {
        id: "event-date",
        label: "Event date validity",
        status: "blocked",
        detail: `Date ${params.resolvedDate} is in the past (today is ${params.today}).`,
      };
      return {checks: [check], violation: {field: "date", check, reply: `Event date ${params.resolvedDate} is in the past; choose ${params.today} or later.`}};
    }
    checks.push({id: "event-date", label: "Event date validity", status: "passed", detail: `${params.resolvedDate} is a valid future date.`});
  }

  if (params.guests !== undefined) {
    if (!Number.isInteger(params.guests) || params.guests < 1 || params.guests > MAX_GUESTS) {
      const check: GuardrailCheck = {
        id: "guest-bounds",
        label: "Guest count bounds",
        status: "blocked",
        detail: `Guest count (${params.guests}) must be a whole number from 1 to ${MAX_GUESTS.toLocaleString()}.`,
      };
      return {checks: [...checks, check], violation: {field: "guests", check, reply: `Guest count must be a whole number between 1 and ${MAX_GUESTS.toLocaleString()}.`}};
    }
    checks.push({id: "guest-bounds", label: "Guest count bounds", status: "passed", detail: `${params.guests.toLocaleString()} guests within 1–${MAX_GUESTS.toLocaleString()} limit.`});
  }

  if (params.budgetMajor !== undefined) {
    if (!Number.isFinite(params.budgetMajor) || params.budgetMajor <= 0 || params.budgetMajor > MAX_BUDGET_MAJOR) {
      const check: GuardrailCheck = {
        id: "budget-bounds",
        label: "Budget bounds",
        status: "blocked",
        detail: `Budget (${params.budgetMajor}) must be positive and at most ${MAX_BUDGET_MAJOR.toLocaleString()} ${params.currency}.`,
      };
      return {checks: [...checks, check], violation: {field: "budget", check, reply: `Total budget must be greater than zero and within ${MAX_BUDGET_MAJOR.toLocaleString()} ${params.currency}.`}};
    }
    checks.push({
      id: "budget-bounds",
      label: "Budget bounds",
      status: "passed",
      detail: `Budget ${money(Math.round(params.budgetMajor * 100), params.currency)} is positive and within bounds.`,
    });
  }

  if (params.rawStart !== undefined && params.rawStart.trim() !== "" && !params.resolvedStart) {
    const check: GuardrailCheck = {id: "event-hours", label: "Event hours", status: "blocked", detail: `Invalid start time "${params.rawStart}".`};
    return {checks: [...checks, check], violation: {check, reply: `Invalid start time "${params.rawStart}". Use HH:mm format.`}};
  }
  if (params.rawEnd !== undefined && params.rawEnd.trim() !== "" && !params.resolvedEnd) {
    const check: GuardrailCheck = {id: "event-hours", label: "Event hours", status: "blocked", detail: `Invalid end time "${params.rawEnd}".`};
    return {checks: [...checks, check], violation: {check, reply: `Invalid end time "${params.rawEnd}". Use HH:mm format.`}};
  }
  if (params.resolvedStart && params.resolvedEnd && params.resolvedStart >= params.resolvedEnd) {
    const check: GuardrailCheck = {
      id: "event-hours",
      label: "Event hours",
      status: "blocked",
      detail: `End time (${params.resolvedEnd}) must be after start time (${params.resolvedStart}).`,
    };
    return {checks: [...checks, check], violation: {check, reply: `End time (${params.resolvedEnd}) must be after start time (${params.resolvedStart}).`}};
  }

  return {checks};
}

export async function executeToolCall(
  call: ParsedToolCall,
  lang: AssistantLanguage,
  rt: ExecutorRuntime,
): Promise<ToolExecutionResult> {
  const steps: string[] = ["Understanding your request"];
  const current = rt.activeEvent;

  switch (call.name) {
    case "confirm_pending_action": {
      if (rt.pendingConfirmation) {
        const pending = rt.pendingConfirmation;
        if (call.args.decision === "cancel") {
          rt.setPendingConfirmation(undefined);
          steps.push("Cancelled pending confirmation");
          return {
            ok: true,
            status: "completed",
            steps,
            guardrailChecks: [{id: "confirmation", label: "Action confirmation", status: "passed", detail: "Cancelled safely; no changes applied."}],
            reply: sayInLanguage(lang, {
              en: "Cancelled. No changes were made.",
              hinglish: "Cancel kar diya. Koi change nahi kiya.",
              hi: "रद्द कर दिया गया है। कोई बदलाव नहीं किया गया।",
            }),
          };
        }
        if (pending.budgetReview && pending.toolCall.name === "replan_event") {
          const {eventId, currentBudget, proposedBudget} = pending.budgetReview;
          if (current?.id !== eventId || current.plan.requirements.budget !== currentBudget) {
            rt.setPendingConfirmation(undefined);
            return {ok: false, status: "failed", steps, reply: "The active budget changed. What total should I use for this plan?"};
          }
          const approved = call.args.budget === undefined ? NaN : Math.round(call.args.budget * 100);
          if (!Number.isSafeInteger(approved) || approved <= 0 || approved > proposedBudget) {
            const cap = money(proposedBudget, current.plan.requirements.currency);
            return {
              ok: true,
              status: "awaiting-confirmation",
              awaitingConfirmation: true,
              steps,
              reply: sayInLanguage(lang, {
                en: `What total budget up to ${cap} should I use?`,
                hinglish: `${cap} tak aapka total budget kitna hona chahiye?`,
                hi: `${cap} तक आपका कुल बजट कितना होना चाहिए?`,
              }),
            };
          }
          const recorded = current.expenses.reduce((sum, expense) => sum + expense.amount, 0);
          if (approved < recorded) {
            return {
              ok: true,
              status: "awaiting-confirmation",
              awaitingConfirmation: true,
              steps,
              reply: `You’ve recorded ${money(recorded, current.plan.requirements.currency)} in spending—what total will cover that?`,
            };
          }
          rt.setPendingConfirmation(undefined);
          return executeToolCall({
            name: "replan_event",
            args: {...pending.toolCall.args, budget: approved / 100, isBudgetPercentageChange: undefined, confirmed: true},
          }, lang, rt);
        }
        rt.setPendingConfirmation(undefined);
        const confirmedCall = {...pending.toolCall, args: {...pending.toolCall.args, confirmed: true}} as ParsedToolCall;
        return executeToolCall(confirmedCall, lang, rt);
      }
      if (rt.hasActiveProposal) {
        const applied = await rt.resolveProposal(call.args.decision);
        steps.push(call.args.decision === "confirm" ? "Applied replanning proposal" : "Discarded replanning proposal");
        return {
          ok: applied || call.args.decision === "cancel",
          status: "completed",
          steps,
          guardrailChecks: [{
            id: "proposal-resolution",
            label: "Proposal resolution",
            status: "passed",
            detail: call.args.decision === "confirm" ? "Replanning proposal verified and applied." : "Replanning proposal discarded.",
          }],
          reply: call.args.decision === "confirm"
            ? sayInLanguage(lang, {
                en: "Replanning changes applied and saved.",
                hinglish: "Replan changes apply aur save ho gaye.",
                hi: "रीप्लान बदलाव लागू और सेव कर दिए गए हैं।",
              })
            : sayInLanguage(lang, {
                en: "Proposal discarded.",
                hinglish: "Proposal discard kar diya.",
                hi: "प्रस्ताव रद्द कर दिया गया है।",
              }),
        };
      }
      return {
        ok: false,
        status: "failed",
        steps,
        reply: sayInLanguage(lang, {
          en: "There is no pending action to confirm.",
          hinglish: "Abhi confirm karne ke liye koi pending action nahi hai.",
          hi: "अभी पुष्टि करने के लिए कोई लंबित कार्य नहीं है।",
        }),
      };
    }

    case "undo_last_change": {
      const popped = rt.popUndo(call.args.steps);
      if (!popped) {
        steps.push("Checked undo history");
        return {
          ok: false,
          status: "failed",
          steps,
          reply: sayInLanguage(lang, {
            en: "There is nothing left to undo.",
            hinglish: "Undo karne ke liye koi pichhla change nahi mila.",
            hi: "वापस करने के लिए कोई पिछला बदलाव उपलब्ध नहीं है।",
          }),
        };
      }
      steps.push(`Restoring state before: ${popped.label}`);
      rt.saveEvent(popped.previousEvent);
      rt.selectEvent(popped.previousEvent.id);
      if (rt.autoNavigate) rt.setTab(popped.previousTab);
      rt.setLastModified(popped.section, popped.category);
      steps.push("Previous state restored and saved");
      return {
        ok: true,
        status: "completed",
        steps,
        before: popped.label,
        after: "Restored previous version",
        reply: sayInLanguage(lang, {
          en: `Undid "${popped.label}" and restored the previous saved state.`,
          hinglish: `"${popped.label}" undo kar diya aur pichhla state restore ho gaya.`,
          hi: `"${popped.label}" पूर्ववत कर दिया गया है और पिछला सहेजा हुआ प्लान वापस आ गया है।`,
        }),
      };
    }

    case "navigate_to_page": {
      const {target, eventName} = call.args;
      if (target === "example") {
        return {
          ok: false,
          status: "failed",
          steps,
          reply: sayInLanguage(lang, {
            en: "Start a new plan or open one of your saved events.",
            hinglish: "Naya plan banayein ya saved event kholein.",
            hi: "नया प्लान शुरू करें या अपना सहेजा हुआ इवेंट खोलें।",
          }),
        };
      }
      if (rt.currentScreen === "example") rt.navigateRoute("/");
      if (eventName) {
        const matches = rt.events.filter(item => norm(item.name).includes(norm(eventName)) || norm(eventName).includes(norm(item.name)));
        if (matches.length === 1) {
          steps.push(`Opening event "${matches[0].name}"`);
          rt.selectEvent(matches[0].id);
          const tabMap: Partial<Record<typeof target, Tab>> = {
            overview: "Overview", budget: "Budget", schedule: "Schedule",
            checklist: "Checklist", risks: "Risks & audit", vendors: "Vendors", what_if: "What If?",
          };
          rt.setTab(tabMap[target] ?? "Overview");
          return {
            ok: true,
            status: "completed",
            steps,
            reply: sayInLanguage(lang, {
              en: `Opened ${matches[0].name}.`,
              hinglish: `${matches[0].name} khol diya hai.`,
              hi: `${matches[0].name} खोल दिया गया है।`,
            }),
          };
        }
        if (matches.length > 1) {
          rt.selectEvent(undefined);
          rt.setScreen("events");
          return {
            ok: false,
            status: "failed",
            steps,
            clarificationChoices: matches.slice(0, 5).map(m => m.name),
            reply: `Multiple events match "${eventName}"; which one would you like to open?`,
          };
        }
        if (matches.length === 0 && rt.events.length > 0) {
          rt.selectEvent(undefined);
          rt.setScreen("events");
          return {
            ok: false,
            status: "failed",
            steps,
            clarificationChoices: rt.events.slice(0, 5).map(e => e.name),
            reply: `I couldn't find "${eventName}"; which saved event would you like to open?`,
          };
        }
      }
      if (target === "new" || target === "events") {
        steps.push(target === "new" ? "Opening new event planner" : "Opening saved events");
        rt.selectEvent(undefined);
        rt.setScreen(target);
        return {
          ok: true,
          status: "completed",
          steps,
          reply: target === "new"
            ? sayInLanguage(lang, {en: "Opened the new event planner.", hinglish: "Naya event planner khol diya.", hi: "नया इवेंट प्लानर खोल दिया गया है।"})
            : sayInLanguage(lang, {
                en: `Showing ${rt.events.length} saved ${rt.events.length === 1 ? "event" : "events"}.`,
                hinglish: `${rt.events.length} saved events dikha raha hoon.`,
                hi: `${rt.events.length} सहेजे गए इवेंट दिखाए जा रहे हैं।`,
              }),
        };
      }
      const fallbackEvent = current ?? rt.events[0];
      if (!fallbackEvent) {
        return {
          ok: false,
          status: "failed",
          steps,
          clarificationField: "type",
          clarificationChoices: quickChoicesForField("type"),
          reply: sayInLanguage(lang, {
            en: "You have no active event yet—what type of event would you like to plan?",
            hinglish: "Abhi koi active event nahi hai—aap kaun sa event plan karna chahte hain?",
            hi: "अभी कोई सक्रिय इवेंट नहीं है—आप किस प्रकार का इवेंट प्लान करना चाहते हैं?",
          }),
        };
      }
      if (!current) rt.selectEvent(fallbackEvent.id);
      const tabMap: Record<string, Tab> = {
        overview: "Overview", budget: "Budget", schedule: "Schedule",
        checklist: "Checklist", risks: "Risks & audit", vendors: "Vendors", what_if: "What If?",
      };
      const nextTab = tabMap[target] ?? "Overview";
      steps.push(`Navigating to ${nextTab}`);
      rt.setTab(nextTab);
      return {
        ok: true,
        status: "completed",
        steps,
        reply: sayInLanguage(lang, {
          en: `Switched to ${nextTab} for ${fallbackEvent.name}.`,
          hinglish: `${fallbackEvent.name} ka ${nextTab} section khol diya hai.`,
          hi: `${fallbackEvent.name} का ${nextTab} सेक्शन खोल दिया गया है।`,
        }),
      };
    }

    case "create_event": {
      if (rt.currentScreen === "example") rt.navigateRoute("/");
      const today = localDate();
      const currency = call.args.currency ?? rt.draft?.currency ?? "INR";
      const resolvedDate = call.args.date ? resolveDateInput(call.args.date, "", today) : undefined;
      const resolvedStart = call.args.start ? resolveTimeInput(call.args.start, "") : undefined;
      const resolvedEnd = call.args.end ? resolveTimeInput(call.args.end, "") : undefined;

      const bounds = validateEventInputBounds({
        rawDate: call.args.date,
        resolvedDate: resolvedDate ?? rt.draft?.date,
        guests: call.args.guests ?? rt.draft?.guests,
        budgetMajor: call.args.budget ?? (rt.draft?.budget ? rt.draft.budget / 100 : undefined),
        rawStart: call.args.start,
        resolvedStart: resolvedStart ?? rt.draft?.start,
        rawEnd: call.args.end,
        resolvedEnd: resolvedEnd ?? rt.draft?.end,
        currency,
        today,
      });
      if (bounds.violation) {
        steps.push(`Blocked by guardrail: ${bounds.violation.check.label}`);
        return blockedResult({
          steps,
          reply: bounds.violation.reply,
          guardrailChecks: bounds.checks,
          clarificationField: bounds.violation.field,
          clarificationChoices: bounds.violation.field ? quickChoicesForField(bounds.violation.field, currency) : undefined,
        });
      }

      const merged: Partial<Requirements> = {
        ...rt.draft,
        ...(call.args.type ? {type: call.args.type} : {}),
        ...(resolvedDate ? {date: resolvedDate} : {}),
        ...(call.args.guests !== undefined ? {guests: call.args.guests} : {}),
        ...(call.args.budget !== undefined ? {budget: Math.round(call.args.budget * 100)} : {}),
        currency,
        ...(call.args.name ? {name: call.args.name} : {}),
        ...(call.args.location ? {location: call.args.location} : {}),
        ...(call.args.details ? {details: call.args.details} : {}),
        ...(resolvedStart ? {start: resolvedStart} : {}),
        ...(resolvedEnd ? {end: resolvedEnd} : {}),
        ...(call.args.setting !== undefined ? {setting: call.args.setting} : {}),
        ...(call.args.priorities ? {priorities: call.args.priorities} : {}),
        ...(call.args.dietary ? {dietary: call.args.dietary} : {}),
        ...(call.args.accessibility ? {accessibility: call.args.accessibility} : {}),
      };
      rt.selectEvent(undefined);
      rt.setScreen("new");
      rt.setDraft(merged);

      const missingEntries: Array<{field: ClarificationField; label: string; questionEn: string}> = [];
      if (!merged.type) missingEntries.push({field: "type", label: "event type", questionEn: "What type of event are you planning?"});
      if (!merged.date) missingEntries.push({field: "date", label: "date", questionEn: "What date should I schedule the event for?"});
      if (!merged.guests) missingEntries.push({field: "guests", label: "guest count", questionEn: "How many guests are attending?"});
      if (!merged.budget) missingEntries.push({field: "budget", label: "budget", questionEn: "What is your total event budget?"});

      if (missingEntries.length) {
        const nextMissing = missingEntries[0];
        const missingLabels = missingEntries.map(entry => entry.label);
        const joinedEn = missingLabels.length === 1
          ? nextMissing.questionEn
          : `To create your plan, what is the ${missingLabels.slice(0, -1).join(", ")} and ${missingLabels[missingLabels.length - 1]}?`;
        steps.push(`Captured partial event draft (waiting for ${missingLabels.join(", ")})`);
        return {
          ok: true,
          status: "completed",
          steps,
          guardrailChecks: bounds.checks,
          clarificationField: nextMissing.field,
          clarificationChoices: quickChoicesForField(nextMissing.field, currency),
          reply: sayInLanguage(lang, {
            en: joinedEn,
            hinglish: `Plan banane ke liye ${missingLabels.join(" aur ")} batayein.`,
            hi: `प्लान बनाने के लिए कृपया ${missingLabels.join(" और ")} बताएं।`,
          }),
        };
      }
      const parsed = validRequirements(today).safeParse(merged);
      if (!parsed.success) {
        const msg = parsed.error.issues[0].message;
        steps.push("Validation check flagged event input");
        return blockedResult({
          steps,
          reply: msg,
          guardrailChecks: [...bounds.checks, {id: "requirements-schema", label: "Event requirements", status: "blocked", detail: msg}],
        });
      }

      const perGuest = evaluatePerGuestSpend(parsed.data.budget, parsed.data.guests, parsed.data.currency);
      const preflightChecks: GuardrailCheck[] = [
        ...bounds.checks,
        {id: "per-guest-spend", label: "Per-guest spend feasibility", status: perGuest.status, detail: perGuest.detail},
      ];
      if (perGuest.status === "warning" && !call.args.confirmed) {
        const prompt = sayInLanguage(lang, {
          en: `${perGuest.detail} Confirm to generate anyway, or cancel to adjust your budget or guest count?`,
          hinglish: `${perGuest.detail} Kya aap isi budget ke saath plan banana confirm karte hain ya cancel?`,
          hi: `${perGuest.detail} क्या आप इसी बजट के साथ प्लान बनाने की पुष्टि करते हैं या रद्द करें?`,
        });
        return requestConfirmation({
          rt,
          call,
          prompt,
          steps,
          before: "New event draft",
          after: `${parsed.data.type} · ${parsed.data.guests.toLocaleString()} guests · ${money(parsed.data.budget, parsed.data.currency)}`,
          guardrailChecks: preflightChecks,
        });
      }

      steps.push("Dispatching Mastermind, Workhorse, and Devil's Advocate");
      const plan = await rt.generatePlan(parsed.data);
      if (!plan) {
        steps.push("Planning did not complete");
        return {
          ok: false,
          status: "failed",
          steps,
          guardrailChecks: preflightChecks,
          reply: sayInLanguage(lang, {
            en: "Could not complete plan generation. Check the status notice for details.",
            hinglish: "Plan generate nahi ho paya. Screen par notice dekhein.",
            hi: "प्लान बनाना पूरा नहीं हो सका। कृपया स्क्रीन पर संदेश देखें।",
          }),
        };
      }
      rt.setDraft(undefined);
      steps.push(plan.status === "approved" ? "Plan audited and approved" : "Draft saved with review findings");
      const totalFindings = plan.validationIssues.length + plan.audit.issues.length;
      const finalChecks: GuardrailCheck[] = [
        ...preflightChecks,
        {
          id: "plan-audit",
          label: "Devil's Advocate audit",
          status: plan.status === "approved" ? "passed" : "warning",
          detail: plan.status === "approved" ? "Deterministic and audit checks passed." : `${totalFindings} finding(s) flagged for review.`,
        },
      ];
      return {
        ok: true,
        status: "completed",
        steps,
        guardrailChecks: finalChecks,
        after: `${plan.requirements.type} · ${plan.requirements.guests} guests · ${money(plan.requirements.budget, plan.requirements.currency)}`,
        reply: plan.status === "approved"
          ? sayInLanguage(lang, {
              en: `Created and approved your ${plan.requirements.type} plan for ${plan.requirements.guests} guests with a ${money(plan.requirements.budget, plan.requirements.currency)} budget.`,
              hinglish: `${plan.requirements.guests} mehmano ke liye ${money(plan.requirements.budget, plan.requirements.currency)} budget me ${plan.requirements.type} plan ban gaya aur Devil's Advocate ne approve kar diya!`,
              hi: `${plan.requirements.guests} मेहमानों के लिए ${money(plan.requirements.budget, plan.requirements.currency)} बजट में ${plan.requirements.type} प्लान तैयार और अनुमोदित हो गया है।`,
            })
          : sayInLanguage(lang, {
              en: `Created your ${plan.requirements.type} draft. Devil's Advocate flagged ${totalFindings} findings to review.`,
              hinglish: `${plan.requirements.type} plan taiyar hai, par Devil's Advocate ne ${totalFindings} points review ke liye mark kiye hain.`,
              hi: `${plan.requirements.type} प्लान तैयार है, लेकिन डेविल्स एडवोकेट ने समीक्षा के लिए ${totalFindings} बिंदु चिह्नित किए हैं।`,
            }),
      };
    }

    case "redistribute_budget": {
      if (!current) {
        return {ok: false, status: "failed", steps, reply: "Open or create an event first before redistributing budget."};
      }
      steps.push("Opening budget manager");
      maybeNavigate(rt, "Budget");
      steps.push("Checking available funds across categories");

      const categories = current.plan.budget.categories;
      const fromMatches = findMatchingCategories(categories, call.args.fromCategory);
      const toMatches = findMatchingCategories(categories, call.args.toCategory);
      if (fromMatches.length !== 1 || toMatches.length !== 1) {
        const names = categories.map(c => c.name).join(", ");
        steps.push("Category match was missing or ambiguous");
        return blockedResult({
          steps,
          clarificationChoices: categories.map(c => c.name),
          guardrailChecks: [{id: "category-match", label: "Budget category match", status: "blocked", detail: `Could not uniquely match "${call.args.fromCategory}" and "${call.args.toCategory}".`}],
          reply: sayInLanguage(lang, {
            en: `Which exact categories did you mean between ${names}?`,
            hinglish: `"${call.args.fromCategory}" aur "${call.args.toCategory}" clear match nahi hue; inme se kaun si categories hain: ${names}?`,
            hi: `"${call.args.fromCategory}" और "${call.args.toCategory}" स्पष्ट नहीं मिले; इनमें से कौन-सी श्रेणियाँ चुनें: ${names}?`,
          }),
        });
      }
      const fromCat = fromMatches[0];
      const toCat = toMatches[0];
      if (fromCat.id === toCat.id) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "category-distinct", label: "Distinct categories", status: "blocked", detail: `Source and destination both resolved to ${fromCat.name}.`}],
          reply: "Choose two different budget categories to redistribute funds.",
        });
      }
      const deltaMinor = Math.round(call.args.amount * 100);
      const currency = current.plan.requirements.currency;
      const totalBudget = current.plan.requirements.budget;
      if (!Number.isFinite(call.args.amount) || deltaMinor <= 0 || call.args.amount > MAX_BUDGET_MAJOR) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "amount-positive", label: "Transfer amount bounds", status: "blocked", detail: `Transfer amount (${call.args.amount}) must be positive and within bounds.`}],
          reply: "Enter a positive transfer amount within budget limits.",
        });
      }
      if (fromCat.total < deltaMinor) {
        steps.push("Insufficient funds in source category");
        return blockedResult({
          steps,
          before: `${fromCat.name}: ${money(fromCat.total, currency)}`,
          guardrailChecks: [{
            id: "category-funds",
            label: "Source category funds",
            status: "blocked",
            detail: `${fromCat.name} only has ${money(fromCat.total, currency)}, so moving ${money(deltaMinor, currency)} exceeds its allocation.`,
          }],
          reply: sayInLanguage(lang, {
            en: `${fromCat.name} only has ${money(fromCat.total, currency)}, so I cannot reduce it by ${money(deltaMinor, currency)}.`,
            hinglish: `${fromCat.name} me sirf ${money(fromCat.total, currency)} hai, isliye ${money(deltaMinor, currency)} kam nahi kar sakte.`,
            hi: `${fromCat.name} में केवल ${money(fromCat.total, currency)} हैं, इसलिए ${money(deltaMinor, currency)} कम नहीं किए जा सकते।`,
          }),
        });
      }
      if (toCat.total + deltaMinor > totalBudget) {
        return blockedResult({
          steps,
          guardrailChecks: [{
            id: "total-budget-cap",
            label: "Total budget ceiling",
            status: "blocked",
            detail: `Resulting ${toCat.name} allocation (${money(toCat.total + deltaMinor, currency)}) exceeds total budget (${money(totalBudget, currency)}).`,
          }],
          reply: `${toCat.name} cannot exceed the total budget of ${money(totalBudget, currency)}.`,
        });
      }

      const newFromTotal = fromCat.total - deltaMinor;
      const newToTotal = toCat.total + deltaMinor;
      const beforeSummary = `${toCat.name}: ${money(toCat.total, currency)} · ${fromCat.name}: ${money(fromCat.total, currency)}`;
      const afterSummary = `${toCat.name}: ${money(newToTotal, currency)} · ${fromCat.name}: ${money(newFromTotal, currency)}`;
      const fromSpent = current.expenses.filter(e => e.categoryId === fromCat.id).reduce((s, e) => s + e.amount, 0);

      const warnings: GuardrailCheck[] = [];
      if (newFromTotal < fromSpent) {
        warnings.push({
          id: "spending-coverage",
          label: "Recorded expense coverage",
          status: "warning",
          detail: `${fromCat.name} drops to ${money(newFromTotal, currency)}, below ${money(fromSpent, currency)} already spent.`,
        });
      }
      if (newFromTotal === 0) {
        warnings.push({
          id: "category-depletion",
          label: fromCat.contingency ? "Contingency reserve depletion" : "Category depletion",
          status: "warning",
          detail: `${fromCat.name} will drop from ${money(fromCat.total, currency)} to ${money(0, currency)}.`,
        });
      }
      const passedChecks: GuardrailCheck[] = [
        {id: "category-funds", label: "Source category funds", status: "passed", detail: `${fromCat.name} covers ${money(deltaMinor, currency)}.`},
        {id: "budget-balance", label: "Total budget balance", status: "passed", detail: `Total stays balanced at ${money(totalBudget, currency)}.`},
      ];
      if (warnings.length && !call.args.confirmed) {
        return requestConfirmation({
          rt,
          call,
          steps,
          before: beforeSummary,
          after: afterSummary,
          guardrailChecks: [...warnings, ...passedChecks],
          prompt: `${warnings.map(w => w.detail).join(" ")} Confirm to proceed, or cancel?`,
        });
      }

      steps.push(`Moving ${money(deltaMinor, currency)} from ${fromCat.name} to ${toCat.name}`);
      const updatedCategories = categories.map(cat => {
        if (cat.id === fromCat.id) return rebalanceCategoryItems(cat, newFromTotal);
        if (cat.id === toCat.id) return rebalanceCategoryItems(cat, newToTotal);
        return cat;
      });
      const nextPlan: Plan = {...current.plan, budget: {categories: updatedCategories}};
      steps.push("Validating the revised budget");
      const validationIssues = validatePlan(nextPlan);
      if (validationIssues.some(issue => issue.section === "budget")) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "budget-validation", label: "Budget balance validation", status: "blocked", detail: validationIssues[0].explanation}],
          reply: validationIssues[0].explanation,
        });
      }

      rt.pushUndo({
        label: `Move ${money(deltaMinor, currency)} from ${fromCat.name} to ${toCat.name}`,
        previousEvent: current,
        previousTab: rt.activeTab,
        section: "budget",
        category: toCat.name,
      });
      rt.saveEvent({...current, plan: {...nextPlan, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}});
      rt.setLastModified("budget", toCat.name);
      const highlightId = `budget-cat-${toCat.id}`;
      rt.triggerHighlight(highlightId);
      steps.push("Changes saved successfully");

      return {
        ok: true,
        status: "completed",
        steps,
        before: beforeSummary,
        after: afterSummary,
        highlightId,
        guardrailChecks: [...passedChecks, ...warnings],
        reply: sayInLanguage(lang, {
          en: `Moved ${money(deltaMinor, currency)} from ${fromCat.name} to ${toCat.name}. ${toCat.name} is now ${money(newToTotal, currency)} and ${fromCat.name} is ${money(newFromTotal, currency)}. Total budget remains ${money(totalBudget, currency)}.`,
          hinglish: `${toCat.name} ka budget ${money(deltaMinor, currency)} badhakar ${money(newToTotal, currency)} kar diya aur ${fromCat.name} ka ${money(newFromTotal, currency)} kar diya. Total budget ${money(totalBudget, currency)} par balanced hai.`,
          hi: `${toCat.name} का बजट ${money(deltaMinor, currency)} बढ़ाकर ${money(newToTotal, currency)} और ${fromCat.name} का ${money(newFromTotal, currency)} कर दिया गया है। कुल बजट ${money(totalBudget, currency)} पर संतुलित है।`,
        }),
      };
    }

    case "update_budget": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to update its budget."};
      const currency = current.plan.requirements.currency;
      if (!Number.isFinite(call.args.amount) || call.args.amount < 0 || call.args.amount > MAX_BUDGET_MAJOR) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "budget-nonnegative", label: "Budget bounds", status: "blocked", detail: `Amount (${call.args.amount}) must be non-negative and within ${MAX_BUDGET_MAJOR.toLocaleString()} ${currency}.`}],
          reply: "Budget amounts cannot be negative or exceed supported limits.",
        });
      }
      if (call.args.mode !== "set" && call.args.amount === 0) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "amount-positive", label: "Adjustment amount", status: "blocked", detail: `Provide a positive amount to ${call.args.mode} the budget.`}],
          reply: `Provide a positive amount to ${call.args.mode} the budget.`,
        });
      }
      const targetCategoryName = call.args.categoryName ?? rt.lastModifiedCategory;
      if (!targetCategoryName) {
        const currentTotal = current.plan.requirements.budget;
        const deltaMinor = call.args.isPercentage
          ? Math.round((currentTotal * call.args.amount) / 100)
          : Math.round(call.args.amount * 100);
        const nextTotalMinor = call.args.mode === "increase"
          ? currentTotal + deltaMinor
          : call.args.mode === "decrease"
            ? currentTotal - deltaMinor
            : deltaMinor;
        if (nextTotalMinor <= 0 || nextTotalMinor > MAX_BUDGET_MINOR) {
          return blockedResult({
            steps,
            before: `Total: ${money(currentTotal, currency)}`,
            guardrailChecks: [{id: "total-budget-bounds", label: "Total budget bounds", status: "blocked", detail: `Resulting total budget (${money(nextTotalMinor, currency)}) must stay greater than zero and within max cap.`}],
            reply: "The total budget must remain positive and within supported bounds.",
          });
        }
        return executeToolCall({
          name: "replan_event",
          args: {
            budget: nextTotalMinor / 100,
            confirmed: call.args.confirmed,
            request: `Update total budget to ${money(nextTotalMinor, currency)}.`,
          },
        }, lang, rt);
      }

      maybeNavigate(rt, "Budget");
      steps.push(`Locating ${targetCategoryName} category`);
      const categories = current.plan.budget.categories;
      const matches = findMatchingCategories(categories, targetCategoryName);
      if (matches.length !== 1) {
        const options = (matches.length > 1 ? matches : categories).map(c => c.name);
        return blockedResult({
          steps,
          clarificationChoices: options,
          guardrailChecks: [{id: "category-match", label: "Category match", status: "blocked", detail: `Could not uniquely match "${targetCategoryName}".`}],
          reply: `Which budget category did you mean: ${options.join(", ")}?`,
        });
      }
      const target = matches[0];
      const deltaMinor = call.args.isPercentage
        ? Math.round((target.total * call.args.amount) / 100)
        : Math.round(call.args.amount * 100);
      const nextCatTotal = call.args.mode === "increase"
        ? target.total + deltaMinor
        : call.args.mode === "decrease"
          ? target.total - deltaMinor
          : deltaMinor;
      if (nextCatTotal < 0) {
        return blockedResult({
          steps,
          before: `${target.name}: ${money(target.total, currency)}`,
          guardrailChecks: [{id: "category-nonnegative", label: "Category non-negative", status: "blocked", detail: `${target.name} cannot become negative (${money(nextCatTotal, currency)}).`}],
          reply: `${target.name} cannot be negative.`,
        });
      }
      const diff = nextCatTotal - target.total;
      const reserve = categories.find(c => c.id !== target.id && c.contingency) ?? categories.find(c => c.id !== target.id);
      if (diff !== 0 && (!reserve || reserve.total - diff < 0 || nextCatTotal > current.plan.requirements.budget)) {
        return blockedResult({
          steps,
          before: `${target.name}: ${money(target.total, currency)}`,
          guardrailChecks: [{
            id: "budget-balance",
            label: "Total budget balance",
            status: "blocked",
            detail: `Changing ${target.name} to ${money(nextCatTotal, currency)} requires ${money(Math.abs(diff), currency)}, exceeding ${reserve?.name ?? "available reserve"} (${money(reserve?.total ?? 0, currency)}) within ${money(current.plan.requirements.budget, currency)} total.`,
          }],
          reply: sayInLanguage(lang, {
            en: `Changing ${target.name} to ${money(nextCatTotal, currency)} needs ${money(Math.abs(diff), currency)} from another category, and ${reserve?.name ?? "other categories"} cannot cover it.`,
            hinglish: `${target.name} ko ${money(nextCatTotal, currency)} karne ke liye ${money(Math.abs(diff), currency)} ki zaroorat hai, jo ${reserve?.name ?? "reserve"} me available nahi hai.`,
          }),
        });
      }

      const nextReserveTotal = reserve ? reserve.total - diff : 0;
      const beforeSummary = `${target.name}: ${money(target.total, currency)}${reserve && diff !== 0 ? ` · ${reserve.name}: ${money(reserve.total, currency)}` : ""}`;
      const afterSummary = `${target.name}: ${money(nextCatTotal, currency)}${reserve && diff !== 0 ? ` · ${reserve.name}: ${money(nextReserveTotal, currency)}` : ""}`;
      const catSpent = current.expenses.filter(e => e.categoryId === target.id).reduce((s, e) => s + e.amount, 0);
      const warnings: GuardrailCheck[] = [];
      if (nextCatTotal < catSpent) {
        warnings.push({
          id: "spending-coverage",
          label: "Recorded expense coverage",
          status: "warning",
          detail: `${target.name} drops to ${money(nextCatTotal, currency)}, below ${money(catSpent, currency)} already recorded.`,
        });
      }
      if (target.total > 0 && nextCatTotal === 0) {
        warnings.push({
          id: "category-depletion",
          label: "Category depletion",
          status: "warning",
          detail: `${target.name} will be reduced to ${money(0, currency)}.`,
        });
      }
      if (reserve && diff > 0 && reserve.contingency && reserve.total > 0 && nextReserveTotal === 0) {
        warnings.push({
          id: "contingency-depletion",
          label: "Contingency reserve depletion",
          status: "warning",
          detail: `${reserve.name} contingency buffer drops from ${money(reserve.total, currency)} to ${money(0, currency)}.`,
        });
      }
      const passedChecks: GuardrailCheck[] = [
        {id: "category-nonnegative", label: "Non-negative bounds", status: "passed", detail: `${target.name} stays non-negative at ${money(nextCatTotal, currency)}.`},
        {id: "budget-balance", label: "Total budget balance", status: "passed", detail: `Total stays fixed at ${money(current.plan.requirements.budget, currency)}.`},
      ];
      if (warnings.length && !call.args.confirmed) {
        return requestConfirmation({
          rt,
          call,
          steps,
          before: beforeSummary,
          after: afterSummary,
          guardrailChecks: [...warnings, ...passedChecks],
          prompt: `${warnings.map(w => w.detail).join(" ")} Confirm to apply, or cancel?`,
        });
      }

      steps.push(`Updating ${target.name} and balancing via ${reserve!.name}`);
      const nextCategories = categories.map(cat => {
        if (cat.id === target.id) return rebalanceCategoryItems(cat, nextCatTotal);
        if (cat.id === reserve!.id) return rebalanceCategoryItems(cat, cat.total - diff);
        return cat;
      });
      const nextPlan: Plan = {...current.plan, budget: {categories: nextCategories}};
      const validationIssues = validatePlan(nextPlan);
      rt.pushUndo({
        label: `Update ${target.name} to ${money(nextCatTotal, currency)}`,
        previousEvent: current,
        previousTab: rt.activeTab,
        section: "budget",
        category: target.name,
      });
      rt.saveEvent({...current, plan: {...nextPlan, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}});
      rt.setLastModified("budget", target.name);
      const highlightId = `budget-cat-${target.id}`;
      rt.triggerHighlight(highlightId);
      steps.push("Validated and saved revised budget");
      return {
        ok: true,
        status: "completed",
        steps,
        before: `${target.name}: ${money(target.total, currency)}`,
        after: `${target.name}: ${money(nextCatTotal, currency)}`,
        highlightId,
        guardrailChecks: [...passedChecks, ...warnings],
        reply: sayInLanguage(lang, {
          en: `Updated ${target.name} from ${money(target.total, currency)} to ${money(nextCatTotal, currency)} (balanced with ${reserve!.name}).`,
          hinglish: `${target.name} ko ${money(target.total, currency)} se ${money(nextCatTotal, currency)} kar diya (${reserve!.name} ke sath balanced).`,
          hi: `${target.name} को ${money(target.total, currency)} से बदलकर ${money(nextCatTotal, currency)} कर दिया गया है।`,
        }),
      };
    }

    case "add_expense": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to record an expense."};
      maybeNavigate(rt, "Budget");
      steps.push("Matching expense category and checking budget limits");
      const currency = current.plan.requirements.currency;
      const amountMinor = Math.round(call.args.amount * 100);
      if (!Number.isFinite(call.args.amount) || amountMinor <= 0 || call.args.amount > MAX_BUDGET_MAJOR) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "expense-amount", label: "Expense amount bounds", status: "blocked", detail: `Expense amount (${call.args.amount}) must be positive and within ${MAX_BUDGET_MAJOR.toLocaleString()} ${currency}.`}],
          reply: "Enter a valid positive expense amount.",
        });
      }
      if (current.expenses.length >= 250) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "expense-limit", label: "Expense limit", status: "blocked", detail: "Maximum 250 recorded expenses per event reached."}],
          reply: "Maximum 250 recorded expenses per event reached.",
        });
      }
      const today = localDate();
      const expenseDate = call.args.date ? resolveDateInput(call.args.date, "", today) : today;
      if (call.args.date && (!expenseDate || !isValidCalendarDate(expenseDate))) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "expense-date", label: "Expense date validity", status: "blocked", detail: `Invalid expense date "${call.args.date}".`}],
          reply: `Invalid expense date "${call.args.date}".`,
        });
      }
      const catMatches = call.args.categoryName
        ? findMatchingCategories(current.plan.budget.categories, call.args.categoryName)
        : [];
      if (call.args.categoryName && catMatches.length > 1) {
        return blockedResult({
          steps,
          clarificationChoices: catMatches.map(c => c.name),
          guardrailChecks: [{id: "category-match", label: "Expense category match", status: "blocked", detail: `Multiple categories match "${call.args.categoryName}".`}],
          reply: `Which category should I assign this expense to: ${catMatches.map(c => c.name).join(", ")}?`,
        });
      }
      const matchedCat = catMatches[0];
      const parsed = Expense.safeParse({
        id: crypto.randomUUID(),
        name: call.args.name,
        categoryId: matchedCat?.id ?? null,
        amount: amountMinor,
        date: expenseDate,
      });
      if (!parsed.success) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "expense-schema", label: "Expense validation", status: "blocked", detail: parsed.error.issues[0]?.message ?? "Invalid expense entry."}],
          reply: "Enter a valid positive expense amount and date.",
        });
      }
      const prevSpent = current.expenses.reduce((sum, e) => sum + e.amount, 0);
      const nextExpenses = [...current.expenses, parsed.data];
      const nextSpent = prevSpent + amountMinor;

      rt.pushUndo({
        label: `Add expense "${parsed.data.name}"`,
        previousEvent: current,
        previousTab: rt.activeTab,
        section: "budget",
        category: matchedCat?.name,
      });
      rt.saveEvent({...current, expenses: nextExpenses});
      rt.setLastModified("budget", matchedCat?.name);
      const highlightId = `expense-${parsed.data.id}`;
      rt.triggerHighlight(highlightId);
      steps.push("Expense recorded and totals recalculated");

      const remaining = current.plan.requirements.budget - nextSpent;
      const checks: GuardrailCheck[] = [
        {id: "expense-amount", label: "Expense amount", status: "passed", detail: `Recorded ${money(amountMinor, currency)} on ${expenseDate}.`},
        {
          id: "budget-headroom",
          label: "Total budget headroom",
          status: remaining < 0 ? "warning" : "passed",
          detail: remaining < 0
            ? `Total spending (${money(nextSpent, currency)}) exceeds total budget by ${money(Math.abs(remaining), currency)}.`
            : `${money(remaining, currency)} remaining of ${money(current.plan.requirements.budget, currency)}.`,
        },
      ];
      if (matchedCat) {
        const catSpent = nextExpenses.filter(e => e.categoryId === matchedCat.id).reduce((s, e) => s + e.amount, 0);
        checks.push({
          id: "category-headroom",
          label: `${matchedCat.name} headroom`,
          status: catSpent > matchedCat.total ? "warning" : "passed",
          detail: catSpent > matchedCat.total
            ? `${matchedCat.name} spending (${money(catSpent, currency)}) exceeds ${money(matchedCat.total, currency)}.`
            : `${money(matchedCat.total - catSpent, currency)} remaining in ${matchedCat.name}.`,
        });
      }
      return {
        ok: true,
        status: "completed",
        steps,
        before: `Spent: ${money(prevSpent, currency)}`,
        after: `Spent: ${money(nextSpent, currency)}`,
        highlightId,
        guardrailChecks: checks,
        reply: remaining < 0
          ? sayInLanguage(lang, {
              en: `Recorded ${parsed.data.name} for ${money(amountMinor, currency)}. Warning: total spending is now ${money(Math.abs(remaining), currency)} over your budget!`,
              hinglish: `${parsed.data.name} (${money(amountMinor, currency)}) record ho gaya. Dhyan dein: total kharch budget se ${money(Math.abs(remaining), currency)} zyada ho gaya hai!`,
              hi: `${parsed.data.name} (${money(amountMinor, currency)}) दर्ज हो गया है। चेतावनी: कुल खर्च बजट से ${money(Math.abs(remaining), currency)} अधिक हो गया है।`,
            })
          : sayInLanguage(lang, {
              en: `Recorded ${parsed.data.name} for ${money(amountMinor, currency)}. Remaining budget is ${money(remaining, currency)}.`,
              hinglish: `${parsed.data.name} (${money(amountMinor, currency)}) save ho gaya. Ab ${money(remaining, currency)} budget bacha hai.`,
              hi: `${parsed.data.name} (${money(amountMinor, currency)}) सहेजा गया। शेष बजट ${money(remaining, currency)} है।`,
            }),
      };
    }

    case "add_task": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to add a checklist task."};
      maybeNavigate(rt, "Checklist");
      steps.push("Validating deadline and schedule link");
      const today = localDate();
      const rawDatePart = call.args.deadline?.slice(0, 10);
      const rawDate = rawDatePart ? resolveDateInput(rawDatePart, "", today) : current.plan.requirements.date;
      if (rawDatePart && (!rawDate || !isValidCalendarDate(rawDate))) {
        return blockedResult({
          steps,
          clarificationField: "date",
          clarificationChoices: quickChoicesForField("date"),
          guardrailChecks: [{id: "task-deadline", label: "Task deadline", status: "blocked", detail: `Invalid deadline date "${call.args.deadline}".`}],
          reply: `Invalid task deadline "${call.args.deadline}".`,
        });
      }
      if (rawDate < today) {
        return blockedResult({
          steps,
          clarificationField: "date",
          clarificationChoices: quickChoicesForField("date"),
          guardrailChecks: [{id: "task-deadline", label: "Task deadline", status: "blocked", detail: `Task deadline ${rawDate} is in the past (today is ${today}).`}],
          reply: `Task deadline ${rawDate} cannot be in the past; choose today (${today}) or a future date.`,
        });
      }
      const timePart = call.args.deadline?.includes("T") ? resolveTimeInput(call.args.deadline.slice(11, 16), "") : "08:00";
      if (!timePart) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "task-deadline", label: "Task deadline time", status: "blocked", detail: `Invalid deadline time in "${call.args.deadline}".`}],
          reply: `Invalid deadline time in "${call.args.deadline}".`,
        });
      }
      if (current.plan.checklist.items.length >= 45) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "checklist-limit", label: "Checklist capacity", status: "blocked", detail: "Maximum 45 checklist tasks reached."}],
          reply: "Maximum 45 checklist tasks reached.",
        });
      }
      const linkedActivity = call.args.activityTitle
        ? findMatchingItems(current.plan.schedule.items, call.args.activityTitle)[0]
        : undefined;
      const item = ChecklistItem.safeParse({
        id: `task-${crypto.randomUUID().slice(0, 8)}`,
        title: call.args.title,
        category: call.args.category || "Preparation",
        deadline: `${rawDate}T${timePart}`,
        priority: call.args.priority ?? "medium",
        dependencies: [],
        activityId: linkedActivity?.id ?? null,
        completed: false,
        locked: false,
      });
      if (!item.success) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "task-schema", label: "Task input", status: "blocked", detail: item.error.issues[0]?.message ?? "Invalid task fields."}],
          reply: "The task title or deadline format is invalid.",
        });
      }
      const cutoff = linkedActivity?.start ?? `${current.plan.requirements.date}T23:59`;
      if (item.data.deadline >= cutoff && !call.args.confirmed) {
        const warningCheck: GuardrailCheck = {
          id: "task-deadline-order",
          label: "Pre-event deadline order",
          status: "warning",
          detail: `Deadline ${item.data.deadline.replace("T", " ")} is not before ${linkedActivity ? `"${linkedActivity.title}" (${linkedActivity.start.replace("T", " ")})` : "the event end"}.`,
        };
        return requestConfirmation({
          rt,
          call,
          steps,
          before: "New task",
          after: `${item.data.title} (due ${item.data.deadline.replace("T", " ")})`,
          guardrailChecks: [warningCheck],
          prompt: `${warningCheck.detail} Confirm to add anyway, or cancel?`,
        });
      }
      const nextPlan: Plan = {...current.plan, checklist: {...current.plan.checklist, items: [...current.plan.checklist.items, item.data]}};
      const validationIssues = validatePlan(nextPlan, today);
      rt.pushUndo({label: `Add task "${item.data.title}"`, previousEvent: current, previousTab: rt.activeTab, section: "checklist"});
      rt.saveEvent({...current, plan: {...nextPlan, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}});
      rt.setLastModified("checklist");
      const highlightId = `task-item-${item.data.id}`;
      rt.triggerHighlight(highlightId);
      steps.push("Task added to checklist");
      return {
        ok: true,
        status: "completed",
        steps,
        after: `${item.data.title} (due ${item.data.deadline.replace("T", " ")})`,
        highlightId,
        guardrailChecks: [
          {id: "task-deadline", label: "Task deadline", status: "passed", detail: `Due ${item.data.deadline.replace("T", " ")}.`},
          {id: "checklist-limit", label: "Checklist capacity", status: "passed", detail: `${nextPlan.checklist.items.length} of 45 task slots used.`},
        ],
        reply: sayInLanguage(lang, {
          en: `Added task "${item.data.title}" due ${item.data.deadline.replace("T", " ")}.`,
          hinglish: `Task "${item.data.title}" checklist me add kar diya.`,
          hi: `कार्य "${item.data.title}" चेकलिस्ट में जोड़ दिया गया है।`,
        }),
      };
    }

    case "complete_task": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to update tasks."};
      maybeNavigate(rt, "Checklist");
      steps.push(`Finding task "${call.args.taskTitle}"`);
      const matches = findMatchingItems(current.plan.checklist.items, call.args.taskTitle);
      if (!matches.length) {
        return blockedResult({
          steps,
          clarificationChoices: current.plan.checklist.items.slice(0, 5).map(m => m.title),
          guardrailChecks: [{id: "task-match", label: "Checklist task match", status: "blocked", detail: `No task matched "${call.args.taskTitle}".`}],
          reply: `I couldn't find a checklist task matching "${call.args.taskTitle}".`,
        });
      }
      if (matches.length > 1) {
        return blockedResult({
          steps,
          clarificationChoices: matches.slice(0, 5).map(m => m.title),
          guardrailChecks: [{id: "task-match", label: "Checklist task match", status: "blocked", detail: `Multiple tasks matched "${call.args.taskTitle}".`}],
          reply: `Multiple tasks match "${call.args.taskTitle}": ${matches.map(m => m.title).join(", ")}. Which one did you mean?`,
        });
      }
      const target = matches[0];
      if (target.locked) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "locked-protection", label: "Locked item protection", status: "blocked", detail: `Task "${target.title}" is locked and cannot be modified.`}],
          reply: `Task "${target.title}" is locked and protected from changes.`,
        });
      }
      const nextItems = current.plan.checklist.items.map(item =>
        item.id === target.id ? {...item, completed: call.args.completed} : item,
      );
      const nextPlan: Plan = {...current.plan, checklist: {...current.plan.checklist, items: nextItems}};
      const validationIssues = validatePlan(nextPlan);
      rt.pushUndo({
        label: `${call.args.completed ? "Complete" : "Reopen"} task "${target.title}"`,
        previousEvent: current,
        previousTab: rt.activeTab,
        section: "checklist",
      });
      rt.saveEvent({...current, plan: {...nextPlan, validationIssues, status: validationIssues.length ? "needs-review" : current.plan.status}});
      rt.setLastModified("checklist");
      const highlightId = `task-item-${target.id}`;
      rt.triggerHighlight(highlightId);
      const doneCount = nextItems.filter(t => t.completed).length;
      steps.push("Checklist progress updated");
      return {
        ok: true,
        status: "completed",
        steps,
        before: target.completed ? "Completed" : "Pending",
        after: call.args.completed ? "Completed" : "Pending",
        highlightId,
        guardrailChecks: [
          {id: "locked-protection", label: "Locked item protection", status: "passed", detail: `"${target.title}" is unlocked.`},
          {id: "task-progress", label: "Checklist progress", status: "passed", detail: `${doneCount}/${nextItems.length} tasks completed.`},
        ],
        reply: sayInLanguage(lang, {
          en: `${call.args.completed ? "Marked" : "Reopened"} "${target.title}" as ${call.args.completed ? "completed" : "pending"}. ${doneCount} of ${nextItems.length} tasks complete.`,
          hinglish: `"${target.title}" ${call.args.completed ? "complete" : "reopen"} ho gaya. Ab ${doneCount}/${nextItems.length} tasks poore hain.`,
          hi: `"${target.title}" को ${call.args.completed ? "पूर्ण" : "पुनः सक्रिय"} चिह्नित किया गया। ${nextItems.length} में से ${doneCount} कार्य पूरे हैं।`,
        }),
      };
    }

    case "delete_task": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to delete tasks."};
      maybeNavigate(rt, "Checklist");
      const matches = findMatchingItems(current.plan.checklist.items, call.args.taskTitle);
      if (matches.length !== 1) {
        const choices = (matches.length ? matches : current.plan.checklist.items).slice(0, 5).map(m => m.title);
        return blockedResult({
          steps,
          clarificationChoices: choices,
          guardrailChecks: [{id: "task-match", label: "Checklist task match", status: "blocked", detail: matches.length ? `Multiple tasks match "${call.args.taskTitle}".` : `Task "${call.args.taskTitle}" was not found.`}],
          reply: matches.length
            ? `Multiple tasks match "${call.args.taskTitle}": ${matches.map(m => m.title).join(", ")}. Which one should I delete?`
            : `Couldn't find task "${call.args.taskTitle}".`,
        });
      }
      const target = matches[0];
      if (target.locked) {
        return blockedResult({
          steps,
          before: target.title,
          guardrailChecks: [{id: "locked-protection", label: "Locked item protection", status: "blocked", detail: `Task "${target.title}" is locked and protected from deletion.`}],
          reply: `Task "${target.title}" is locked and cannot be deleted.`,
        });
      }
      const dependents = current.plan.checklist.items.filter(i => i.dependencies.includes(target.id));
      const deleteChecks: GuardrailCheck[] = [
        {id: "locked-protection", label: "Locked item protection", status: "passed", detail: `"${target.title}" is unlocked.`},
        {id: "destructive-delete", label: "Destructive delete", status: "warning", detail: `Deleting "${target.title}" removes it from your checklist.`},
      ];
      if (target.completed) {
        deleteChecks.push({
          id: "completed-protection",
          label: "Completed task protection",
          status: "warning",
          detail: `"${target.title}" is already marked completed; deleting erases that completion record.`,
        });
      }
      if (dependents.length) {
        deleteChecks.push({
          id: "dependency-impact",
          label: "Dependent tasks",
          status: "warning",
          detail: `${dependents.length} dependent task(s) will have their prerequisite link removed.`,
        });
      }
      if (!call.args.confirmed) {
        const prompt = sayInLanguage(lang, {
          en: `Confirm deleting${target.completed ? " completed" : ""} task "${target.title}"? Say yes to confirm or cancel.`,
          hinglish: `Kya task "${target.title}" delete kar doon? Confirm ya cancel bolein.`,
          hi: `क्या आप कार्य "${target.title}" को हटाना चाहते हैं? पुष्टि करने के लिए हाँ या रद्द करें बोलें।`,
        });
        return requestConfirmation({
          rt,
          call,
          prompt,
          steps,
          before: `${target.title} (${target.completed ? "Completed" : "Pending"})`,
          after: "Removed from checklist",
          guardrailChecks: deleteChecks,
        });
      }
      const nextItems = current.plan.checklist.items
        .filter(item => item.id !== target.id)
        .map(item => ({...item, dependencies: item.dependencies.filter(id => id !== target.id)}));
      const nextPlan: Plan = {...current.plan, checklist: {...current.plan.checklist, items: nextItems}};
      const validationIssues = validatePlan(nextPlan);
      rt.pushUndo({label: `Delete task "${target.title}"`, previousEvent: current, previousTab: rt.activeTab, section: "checklist"});
      rt.saveEvent({...current, plan: {...nextPlan, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}});
      rt.setLastModified("checklist");
      steps.push("Task deleted and dependencies cleaned");
      return {
        ok: true,
        status: "completed",
        steps,
        before: target.title,
        after: "Deleted",
        guardrailChecks: [
          {id: "locked-protection", label: "Locked item protection", status: "passed", detail: `"${target.title}" was unlocked.`},
          {id: "destructive-delete", label: "Confirmed deletion", status: "passed", detail: `Confirmed removal of "${target.title}".`},
        ],
        reply: sayInLanguage(lang, {
          en: `Deleted task "${target.title}".`,
          hinglish: `Task "${target.title}" delete kar diya.`,
          hi: `कार्य "${target.title}" हटा दिया गया है।`,
        }),
      };
    }

    case "update_schedule": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to edit its schedule."};
      maybeNavigate(rt, "Schedule");
      const items = current.plan.schedule.items;
      const matches = findMatchingItems(items, call.args.title);
      if (call.args.action !== "add" && matches.length !== 1) {
        const choices = (matches.length > 1 ? matches : items).slice(0, 5).map(m => m.title);
        return blockedResult({
          steps,
          clarificationChoices: choices,
          guardrailChecks: [{id: "schedule-match", label: "Schedule item match", status: "blocked", detail: matches.length > 1 ? `Multiple activities match "${call.args.title}".` : `Activity "${call.args.title}" was not found.`}],
          reply: matches.length > 1
            ? `Multiple schedule items match "${call.args.title}": ${matches.map(m => m.title).join(", ")}. Which one did you mean?`
            : `Couldn't find schedule activity "${call.args.title}".`,
        });
      }
      const existing = call.args.action === "add" ? undefined : matches[0];
      if (existing?.locked && (call.args.action === "update" || call.args.action === "delete")) {
        return blockedResult({
          steps,
          before: `${existing.title} (${existing.start.slice(11)}–${existing.end.slice(11)}, locked)`,
          guardrailChecks: [{id: "locked-protection", label: "Locked item protection", status: "blocked", detail: `"${existing.title}" is locked; unlock it explicitly before editing or deleting.`}],
          reply: "This activity is locked. Unlock it explicitly before editing or deleting it.",
        });
      }
      if (call.args.action === "delete") {
        if (!existing) return {ok: false, status: "failed", steps, reply: "Activity not found."};
        const linkedTasks = current.plan.checklist.items.filter(t => t.activityId === existing.id);
        const delChecks: GuardrailCheck[] = [
          {id: "locked-protection", label: "Locked item protection", status: "passed", detail: `"${existing.title}" is unlocked.`},
          {id: "destructive-delete", label: "Destructive delete", status: "warning", detail: `Deleting "${existing.title}" removes it from the day-of schedule.`},
        ];
        if (linkedTasks.length) {
          delChecks.push({id: "linked-tasks", label: "Linked checklist tasks", status: "warning", detail: `${linkedTasks.length} checklist task(s) will be unlinked.`});
        }
        if (!call.args.confirmed) {
          const prompt = `Confirm deleting schedule activity "${existing.title}"? Say yes or cancel.`;
          return requestConfirmation({
            rt,
            call,
            prompt,
            steps,
            before: `${existing.title} (${existing.start.slice(11)}–${existing.end.slice(11)})`,
            after: "Removed from schedule",
            guardrailChecks: delChecks,
          });
        }
        const nextItems = items.filter(i => i.id !== existing.id).map(i => ({...i, dependencies: i.dependencies.filter(d => d !== existing.id)}));
        const nextChecklist = {...current.plan.checklist, items: current.plan.checklist.items.map(t => t.activityId === existing.id ? {...t, activityId: null} : t)};
        const nextPlan: Plan = {...current.plan, schedule: {items: nextItems}, checklist: nextChecklist};
        const validationIssues = validatePlan(nextPlan);
        rt.pushUndo({label: `Delete activity "${existing.title}"`, previousEvent: current, previousTab: rt.activeTab, section: "schedule"});
        rt.saveEvent({...current, plan: {...nextPlan, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}});
        steps.push("Activity removed");
        return {
          ok: true,
          status: "completed",
          steps,
          before: `${existing.title} (${existing.start.slice(11)}–${existing.end.slice(11)})`,
          after: "Deleted",
          guardrailChecks: [
            {id: "locked-protection", label: "Locked item protection", status: "passed", detail: `"${existing.title}" was unlocked.`},
            {id: "destructive-delete", label: "Confirmed deletion", status: "passed", detail: `Confirmed removal of "${existing.title}".`},
          ],
          reply: `Deleted activity "${existing.title}".`,
        };
      }

      if (call.args.action === "add" && (!call.args.start || !call.args.end)) {
        return blockedResult({
          steps,
          clarificationChoices: ["10:00–11:00", "12:00–13:00", "15:00–16:00"],
          guardrailChecks: [{id: "schedule-time-required", label: "Activity time window", status: "blocked", detail: `Start and end times are required to schedule "${call.args.title}".`}],
          reply: `What start and end times should I schedule for "${call.args.title}"?`,
        });
      }
      if (call.args.action === "update" && !call.args.start && !call.args.end && !call.args.phase && !call.args.resource &&
          call.args.exclusive === undefined && call.args.capacity === undefined && call.args.notes === undefined) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "schedule-update-fields", label: "Schedule change details", status: "blocked", detail: `No changes specified for "${existing!.title}".`}],
          reply: `What would you like to update on "${existing!.title}" (time, resource, or capacity)?`,
        });
      }
      if (call.args.start && !resolveTimeInput(call.args.start, "")) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "schedule-time-format", label: "Start time format", status: "blocked", detail: `Invalid start time "${call.args.start}".`}],
          reply: `Invalid start time "${call.args.start}". Use HH:mm format.`,
        });
      }
      if (call.args.end && !resolveTimeInput(call.args.end, "")) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "schedule-time-format", label: "End time format", status: "blocked", detail: `Invalid end time "${call.args.end}".`}],
          reply: `Invalid end time "${call.args.end}". Use HH:mm format.`,
        });
      }
      const startTime = call.args.start ? resolveTimeInput(call.args.start, "") : existing!.start.slice(11);
      const endTime = call.args.end ? resolveTimeInput(call.args.end, "") : existing!.end.slice(11);
      if (startTime >= endTime) {
        return blockedResult({
          steps,
          before: existing ? `${existing.start.slice(11)}–${existing.end.slice(11)}` : undefined,
          guardrailChecks: [{id: "schedule-time-order", label: "Time window order", status: "blocked", detail: `End time (${endTime}) must be after start time (${startTime}).`}],
          reply: `End time (${endTime}) must be after start time (${startTime}).`,
        });
      }
      if (call.args.capacity !== undefined && (!Number.isInteger(call.args.capacity) || call.args.capacity < 1 || call.args.capacity > MAX_GUESTS)) {
        return blockedResult({
          steps,
          clarificationField: "guests",
          clarificationChoices: quickChoicesForField("guests"),
          guardrailChecks: [{id: "guest-bounds", label: "Activity capacity bounds", status: "blocked", detail: `Capacity (${call.args.capacity}) must be between 1 and ${MAX_GUESTS.toLocaleString()}.`}],
          reply: `Activity capacity must be a whole number between 1 and ${MAX_GUESTS.toLocaleString()}.`,
        });
      }

      const datePrefix = current.plan.requirements.date;
      const candidate = ScheduleItem.safeParse({
        id: existing?.id ?? `activity-${crypto.randomUUID().slice(0, 8)}`,
        title: existing?.title ?? call.args.title,
        start: `${datePrefix}T${startTime}`,
        end: `${datePrefix}T${endTime}`,
        phase: call.args.phase ?? existing?.phase ?? "event",
        resource: call.args.resource ?? existing?.resource ?? items[0]?.resource ?? "Main venue",
        dependencies: existing?.dependencies ?? [],
        exclusive: call.args.exclusive ?? existing?.exclusive ?? true,
        capacity: call.args.capacity ?? existing?.capacity ?? null,
        notes: call.args.notes ?? existing?.notes ?? "",
        locked: call.args.action === "lock" ? true : call.args.action === "unlock" ? false : (existing?.locked ?? false),
      });
      if (!candidate.success || (!existing && items.length >= 28)) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "schedule-limit", label: "Schedule validation", status: "blocked", detail: !existing && items.length >= 28 ? "Maximum 28 schedule activities reached." : "Invalid schedule activity fields."}],
          reply: "Check the activity start/end times and 28-activity schedule limit.",
        });
      }

      const nextItems = existing ? items.map(i => i.id === existing.id ? candidate.data : i) : [...items, candidate.data];
      const nextPlan: Plan = {...current.plan, schedule: {items: nextItems}};
      const validationIssues = validatePlan(nextPlan);

      const isLockToggle = call.args.action === "lock" || call.args.action === "unlock";
      if (!isLockToggle) {
        const overlappingItems = items.filter(other =>
          other.id !== candidate.data.id &&
          (candidate.data.exclusive || other.exclusive) &&
          norm(candidate.data.resource) === norm(other.resource) &&
          candidate.data.start < other.end &&
          other.start < candidate.data.end,
        );
        const lockedOverlap = overlappingItems.find(other => other.locked);
        if (lockedOverlap) {
          return blockedResult({
            steps,
            before: existing ? `${existing.start.slice(11)}–${existing.end.slice(11)}` : "Not scheduled",
            after: `${startTime}–${endTime}`,
            guardrailChecks: [{
              id: "schedule-overlap",
              label: "Locked resource overlap",
              status: "blocked",
              detail: `"${candidate.data.title}" (${startTime}–${endTime}) overlaps locked "${lockedOverlap.title}" (${lockedOverlap.start.slice(11)}–${lockedOverlap.end.slice(11)}) on ${candidate.data.resource}.`,
            }],
            reply: `"${candidate.data.title}" (${startTime}–${endTime}) cannot overlap locked activity "${lockedOverlap.title}" on ${candidate.data.resource}.`,
          });
        }

        const scheduleWarnings: GuardrailCheck[] = [];
        for (const other of overlappingItems) {
          scheduleWarnings.push({
            id: `schedule-overlap-${other.id}`,
            label: "Exclusive resource overlap",
            status: "warning",
            detail: `"${candidate.data.title}" (${startTime}–${endTime}) overlaps "${other.title}" (${other.start.slice(11)}–${other.end.slice(11)}) on ${candidate.data.resource}.`,
          });
        }
        const relevantIssues = validationIssues.filter(issue =>
          issue.section === "schedule" &&
          issue.affectedIds.includes(candidate.data.id) &&
          !issue.explanation.includes("overlaps with"),
        );
        for (const issue of relevantIssues) {
          scheduleWarnings.push({
            id: "schedule-constraints",
            label: "Schedule feasibility",
            status: "warning",
            detail: issue.explanation,
          });
        }
        if (scheduleWarnings.length && !call.args.confirmed) {
          return requestConfirmation({
            rt,
            call,
            steps,
            before: existing ? `${existing.title}: ${existing.start.slice(11)}–${existing.end.slice(11)}` : "Not scheduled",
            after: `${candidate.data.title}: ${startTime}–${endTime} (${candidate.data.resource})`,
            guardrailChecks: [
              ...scheduleWarnings,
              {id: "schedule-time-order", label: "Time window order", status: "passed", detail: `${startTime}–${endTime} is valid.`},
            ],
            prompt: `${scheduleWarnings[0].detail} Confirm to save with this conflict, or cancel?`,
          });
        }
      }

      rt.pushUndo({
        label: `${call.args.action} activity "${candidate.data.title}"`,
        previousEvent: current,
        previousTab: rt.activeTab,
        section: "schedule",
      });
      rt.saveEvent({...current, plan: {...nextPlan, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}});
      rt.setLastModified("schedule");
      const highlightId = `schedule-item-${candidate.data.id}`;
      rt.triggerHighlight(highlightId);
      steps.push("Schedule updated and checked for overlaps");
      const scheduleConflicts = validationIssues.filter(i => i.section === "schedule");
      return {
        ok: true,
        status: "completed",
        steps,
        before: existing ? `${existing.start.slice(11)}-${existing.end.slice(11)}` : undefined,
        after: `${candidate.data.start.slice(11)}-${candidate.data.end.slice(11)}`,
        highlightId,
        guardrailChecks: [
          {id: "locked-protection", label: "Lock state", status: "passed", detail: isLockToggle ? `"${candidate.data.title}" is now ${candidate.data.locked ? "locked" : "unlocked"}.` : `"${candidate.data.title}" is unlocked.`},
          {id: "schedule-time-order", label: "Time window order", status: "passed", detail: `${startTime}–${endTime} is valid.`},
          {
            id: "schedule-overlap",
            label: "Overlap & hours check",
            status: scheduleConflicts.length ? "warning" : "passed",
            detail: scheduleConflicts.length ? scheduleConflicts[0].explanation : `No exclusive conflicts on ${candidate.data.resource}.`,
          },
        ],
        reply: scheduleConflicts.length
          ? `Updated "${candidate.data.title}", but detected a schedule conflict: ${scheduleConflicts[0].explanation}`
          : `Updated "${candidate.data.title}" (${candidate.data.start.slice(11)}–${candidate.data.end.slice(11)}).`,
      };
    }

    case "update_event_details": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to update its details."};
      const today = localDate();
      const resolvedDate = call.args.date ? resolveDateInput(call.args.date, "", today) : undefined;
      const resolvedStart = call.args.start ? resolveTimeInput(call.args.start, "") : undefined;
      const resolvedEnd = call.args.end ? resolveTimeInput(call.args.end, "") : undefined;
      const bounds = validateEventInputBounds({
        rawDate: call.args.date,
        resolvedDate,
        guests: call.args.guests,
        rawStart: call.args.start,
        resolvedStart: resolvedStart ?? current.plan.requirements.start,
        rawEnd: call.args.end,
        resolvedEnd: resolvedEnd ?? current.plan.requirements.end,
        currency: current.plan.requirements.currency,
        today,
      });
      if (bounds.violation) {
        return blockedResult({
          steps,
          reply: bounds.violation.reply,
          guardrailChecks: bounds.checks,
          clarificationField: bounds.violation.field,
          clarificationChoices: bounds.violation.field ? quickChoicesForField(bounds.violation.field, current.plan.requirements.currency) : undefined,
        });
      }
      if (call.args.guests !== undefined || call.args.date !== undefined || call.args.location !== undefined ||
          call.args.details !== undefined || call.args.priorities !== undefined || call.args.dietary !== undefined ||
          call.args.accessibility !== undefined || call.args.setting !== undefined || call.args.start !== undefined || call.args.end !== undefined) {
        if (call.args.name && call.args.name !== current.name) return {ok: false, status: "failed", steps, reply: "Please rename the event separately so the replanning proposal preserves the correct event identity."};
        return executeToolCall({
          name: "replan_event",
          args: {
            ...(call.args.guests !== undefined ? {guests: call.args.guests} : {}),
            ...(call.args.date ? {date: call.args.date} : {}),
            ...(call.args.setting !== undefined ? {setting: call.args.setting} : {}),
            ...(call.args.priorities !== undefined ? {priorities: call.args.priorities} : {}),
            ...(call.args.location !== undefined ? {location: call.args.location} : {}),
            ...(call.args.details !== undefined ? {details: call.args.details} : {}),
            ...(call.args.dietary !== undefined ? {dietary: call.args.dietary} : {}),
            ...(call.args.accessibility !== undefined ? {accessibility: call.args.accessibility} : {}),
            ...(call.args.start !== undefined ? {start: call.args.start} : {}),
            ...(call.args.end !== undefined ? {end: call.args.end} : {}),
            confirmed: call.args.confirmed,
            request: "Update event requirements and keep schedule, budget, vendors and preparation aligned.",
          },
        }, lang, rt);
      }
      if (!call.args.name && call.args.location === undefined && call.args.details === undefined &&
          call.args.priorities === undefined && call.args.dietary === undefined && call.args.accessibility === undefined &&
          call.args.setting === undefined && call.args.start === undefined && call.args.end === undefined) {
        return blockedResult({
          steps,
          guardrailChecks: [{id: "event-details", label: "Event detail changes", status: "blocked", detail: "No event detail fields were specified to update."}],
          reply: `Which detail for ${current.name} would you like to update (name, location, setting, times, dietary, or accessibility)?`,
        });
      }
      const nextReq = EventRequirements.safeParse({
        ...current.plan.requirements,
        ...(call.args.name ? {name: call.args.name} : {}),
        ...(call.args.location ? {location: call.args.location} : {}),
        ...(call.args.details ? {details: call.args.details} : {}),
        ...(call.args.priorities ? {priorities: call.args.priorities} : {}),
        ...(call.args.dietary ? {dietary: call.args.dietary} : {}),
        ...(call.args.accessibility ? {accessibility: call.args.accessibility} : {}),
        ...(call.args.setting !== undefined ? {setting: call.args.setting} : {}),
        ...(resolvedStart ? {start: resolvedStart} : {}),
        ...(resolvedEnd ? {end: resolvedEnd} : {}),
      });
      if (!nextReq.success) return {ok: false, status: "failed", steps, reply: nextReq.error.issues[0].message};
      const nextPlan: Plan = {...current.plan, requirements: nextReq.data};
      const validationIssues = validatePlan(nextPlan);
      rt.pushUndo({label: "Update event details", previousEvent: current, previousTab: rt.activeTab, section: "overview"});
      rt.saveEvent({...current, name: call.args.name || current.name, plan: {...nextPlan, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}});
      steps.push("Event details updated and validated");
      return {
        ok: true,
        status: "completed",
        steps,
        guardrailChecks: [{id: "event-details", label: "Event details", status: "passed", detail: `Updated details for ${call.args.name || current.name}.`}],
        reply: `Updated details for ${call.args.name || current.name}.`,
      };
    }

    case "detect_conflicts": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to run conflict detection."};
      steps.push("Running deterministic validation and expense checks");
      const today = localDate();
      const issues = validatePlan(current.plan, today);
      const currency = current.plan.requirements.currency;
      const totalSpent = current.expenses.reduce((sum, e) => sum + e.amount, 0);
      const extraAlerts: string[] = [];
      if (totalSpent > current.plan.requirements.budget) {
        extraAlerts.push(`Actual spending (${money(totalSpent, currency)}) exceeds total budget (${money(current.plan.requirements.budget, currency)}) by ${money(totalSpent - current.plan.requirements.budget, currency)}.`);
      }
      for (const cat of current.plan.budget.categories) {
        const catSpent = current.expenses.filter(e => e.categoryId === cat.id).reduce((s, e) => s + e.amount, 0);
        if (catSpent > cat.total) {
          extraAlerts.push(`${cat.name} spending (${money(catSpent, currency)}) exceeds allocation (${money(cat.total, currency)}).`);
        }
      }
      const budgetIssues = issues.filter(i => i.section === "budget");
      const scheduleIssues = issues.filter(i => i.section === "schedule");
      const checklistIssues = issues.filter(i => i.section === "checklist");
      const checks: GuardrailCheck[] = [
        {
          id: "budget-balance",
          label: "Budget balance & spending",
          status: extraAlerts.length || budgetIssues.length ? "warning" : "passed",
          detail: extraAlerts[0] ?? budgetIssues[0]?.explanation ?? `Balanced at ${money(current.plan.requirements.budget, currency)} with ${money(Math.max(0, current.plan.requirements.budget - totalSpent), currency)} remaining.`,
        },
        {
          id: "schedule-overlap",
          label: "Schedule & room exclusivity",
          status: scheduleIssues.length ? "warning" : "passed",
          detail: scheduleIssues[0]?.explanation ?? `${current.plan.schedule.items.length} activity slot(s) conflict-free.`,
        },
        {
          id: "checklist-deadlines",
          label: "Pre-event deadlines",
          status: checklistIssues.length ? "warning" : "passed",
          detail: checklistIssues[0]?.explanation ?? `${current.plan.checklist.items.length} task deadline(s) verified.`,
        },
        {
          id: "audit-status",
          label: "Devil's Advocate audit",
          status: current.plan.audit.issues.length ? "warning" : "passed",
          detail: current.plan.audit.issues[0]?.explanation ?? "No unresolved audit findings.",
        },
      ];
      const filtered = call.args.scope === "all" ? issues : issues.filter(i => i.section === call.args.scope);
      const allFindings = [...extraAlerts, ...filtered.map(i => i.explanation), ...current.plan.audit.issues.map(i => i.explanation)];
      if (allFindings.length) maybeNavigate(rt, "Risks & audit");
      rt.triggerHighlight("audit-findings");
      steps.push(allFindings.length ? `Found ${allFindings.length} issues` : "All checks passed with zero conflicts");
      return {
        ok: true,
        status: "completed",
        steps,
        highlightId: "audit-findings",
        guardrailChecks: checks,
        reply: allFindings.length
          ? sayInLanguage(lang, {
              en: `Found ${allFindings.length} issues: ${allFindings.slice(0, 3).join(" ")}`,
              hinglish: `${allFindings.length} issues mile hain: ${allFindings.slice(0, 3).join(" ")}`,
              hi: `${allFindings.length} समस्याएं मिलीं: ${allFindings.slice(0, 3).join(" ")}`,
            })
          : sayInLanguage(lang, {
              en: `Everything looks clean! Budget (${money(current.plan.requirements.budget, currency)}), schedule, and checklist have zero conflicts.`,
              hinglish: `Sab theek hai! Budget (${money(current.plan.requirements.budget, currency)}), schedule aur checklist me koi conflict nahi hai.`,
              hi: `सब कुछ सही है! बजट (${money(current.plan.requirements.budget, currency)}), शेड्यूल और चेकलिस्ट में कोई टकराव नहीं है।`,
            }),
      };
    }

    case "replan_event": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to run What-If replanning."};
      const today = localDate();
      const currency = current.plan.requirements.currency;
      const baseBudgetMinor = current.plan.requirements.budget;
      let targetBudgetMinor: number | undefined;
      if (call.args.budget !== undefined) targetBudgetMinor = Math.round(call.args.budget * 100);
      else if (call.args.isBudgetPercentageChange !== undefined) {
        if (!Number.isFinite(call.args.isBudgetPercentageChange) || call.args.isBudgetPercentageChange <= -100 || call.args.isBudgetPercentageChange > 500) {
          return blockedResult({
            steps,
            clarificationField: "budget",
            clarificationChoices: quickChoicesForField("budget", currency),
            guardrailChecks: [{id: "budget-bounds", label: "Budget percentage bounds", status: "blocked", detail: `Percentage change (${call.args.isBudgetPercentageChange}%) cannot reduce budget to zero or below.`}],
            reply: "Budget percentage change must keep the total budget positive and within bounds.",
          });
        }
        targetBudgetMinor = Math.round(baseBudgetMinor * (1 + call.args.isBudgetPercentageChange / 100));
      }

      const resolvedDate = call.args.date ? resolveDateInput(call.args.date, "", today) : undefined;
      const resolvedStart = call.args.start ? resolveTimeInput(call.args.start, "") : undefined;
      const resolvedEnd = call.args.end ? resolveTimeInput(call.args.end, "") : undefined;
      const bounds = validateEventInputBounds({
        rawDate: call.args.date,
        resolvedDate,
        guests: call.args.guests,
        budgetMajor: targetBudgetMinor !== undefined ? targetBudgetMinor / 100 : undefined,
        rawStart: call.args.start,
        resolvedStart: call.args.start === "" ? "" : (resolvedStart ?? current.plan.requirements.start),
        rawEnd: call.args.end,
        resolvedEnd: call.args.end === "" ? "" : (resolvedEnd ?? current.plan.requirements.end),
        currency,
        today,
      });
      if (bounds.violation) {
        return blockedResult({
          steps,
          reply: bounds.violation.reply,
          guardrailChecks: bounds.checks,
          clarificationField: bounds.violation.field,
          clarificationChoices: bounds.violation.field ? quickChoicesForField(bounds.violation.field, currency) : undefined,
        });
      }

      const effectiveBudget = targetBudgetMinor ?? baseBudgetMinor;
      // A substantial increase needs an amount the user selects before we run the planner.
      if (effectiveBudget > baseBudgetMinor && effectiveBudget >= Math.ceil(baseBudgetMinor * 1.25) && !call.args.confirmed) {
        const before = money(baseBudgetMinor, currency);
        const after = money(effectiveBudget, currency);
        const reply = sayInLanguage(lang, {
          en: `Your budget is ${before} and the request would raise it to ${after}—what total are you comfortable with?`,
          hinglish: `Abhi budget ${before} hai aur request se ${after} ho jayega—aap kitna total budget rakhna chahenge?`,
          hi: `अभी बजट ${before} है और इससे ${after} हो जाएगा—आप कितना कुल बजट रखना चाहेंगे?`,
        });
        rt.setPendingConfirmation({
          message: reply,
          toolCall: call,
          budgetReview: {eventId: current.id, currentBudget: baseBudgetMinor, proposedBudget: effectiveBudget},
        });
        return {ok: true, status: "awaiting-confirmation", awaitingConfirmation: true, steps, reply};
      }
      const effectiveGuests = call.args.guests ?? current.plan.requirements.guests;
      const totalSpent = current.expenses.reduce((sum, e) => sum + e.amount, 0);
      const lockedScheduleCount = current.plan.schedule.items.filter(i => i.locked).length;
      const protectedTasksCount = current.plan.checklist.items.filter(t => t.completed || t.locked).length;
      const replanChecks: GuardrailCheck[] = [
        ...bounds.checks,
        {
          id: "locked-completed-protection",
          label: "Locked & completed protection",
          status: "passed",
          detail: `Preserves ${lockedScheduleCount} locked schedule slot(s), ${protectedTasksCount} completed/locked task(s), and ${current.expenses.length} expense(s).`,
        },
      ];
      const warnings: GuardrailCheck[] = [];
      if (targetBudgetMinor !== undefined && targetBudgetMinor < totalSpent) {
        warnings.push({
          id: "expense-floor",
          label: "Recorded spending floor",
          status: "warning",
          detail: `Proposed budget (${money(targetBudgetMinor, currency)}) is below already recorded expenses (${money(totalSpent, currency)}).`,
        });
      }
      if (targetBudgetMinor !== undefined || call.args.guests !== undefined) {
        const perGuest = evaluatePerGuestSpend(effectiveBudget, effectiveGuests, currency);
        if (perGuest.status === "warning") {
          warnings.push({id: "per-guest-spend", label: "Per-guest spend feasibility", status: "warning", detail: perGuest.detail});
        } else {
          replanChecks.push({id: "per-guest-spend", label: "Per-guest spend feasibility", status: "passed", detail: perGuest.detail});
        }
      }
      if (warnings.length && !call.args.confirmed) {
        return requestConfirmation({
          rt,
          call,
          steps,
          before: `${current.plan.requirements.guests} guests · ${money(baseBudgetMinor, currency)}`,
          after: `${effectiveGuests} guests · ${money(effectiveBudget, currency)}`,
          guardrailChecks: [...warnings, ...replanChecks],
          prompt: `${warnings.map(w => w.detail).join(" ")} Confirm to run What-If replanning, or cancel?`,
        });
      }

      maybeNavigate(rt, "What If?");
      const changes: Replan["changes"] = {
        ...(call.args.guests !== undefined ? {guests: call.args.guests} : {}),
        ...(targetBudgetMinor !== undefined ? {budget: targetBudgetMinor} : {}),
        ...(resolvedDate ? {date: resolvedDate} : {}),
        ...(call.args.setting !== undefined ? {setting: call.args.setting} : {}),
        ...(call.args.priorities !== undefined ? {priorities: call.args.priorities} : {}),
        ...(call.args.location !== undefined ? {location: call.args.location} : {}),
        ...(call.args.details !== undefined ? {details: call.args.details} : {}),
        ...(call.args.dietary !== undefined ? {dietary: call.args.dietary} : {}),
        ...(call.args.accessibility !== undefined ? {accessibility: call.args.accessibility} : {}),
        ...(call.args.start !== undefined ? {start: call.args.start === "" ? "" : resolvedStart} : {}),
        ...(call.args.end !== undefined ? {end: call.args.end === "" ? "" : resolvedEnd} : {}),
      };
      steps.push("Launching Mastermind, Workhorse, and Devil's Advocate for What-If replanning");
      const proposal = await rt.runReplan({
        previous: current.plan,
        expenses: current.expenses,
        changes,
        request: call.args.request,
        today,
      });
      if (!proposal) {
        return {ok: false, status: "failed", steps, guardrailChecks: [...warnings, ...replanChecks], reply: "Could not complete the replanning proposal."};
      }
      steps.push("Proposal ready — awaiting acceptance or cancellation");
      return {
        ok: true,
        status: "completed",
        steps,
        before: `${current.plan.requirements.guests} guests · ${money(baseBudgetMinor, currency)}`,
        after: `${proposal.requirements.guests} guests · ${money(proposal.requirements.budget, currency)}`,
        guardrailChecks: [...replanChecks, ...warnings],
        reply: sayInLanguage(lang, {
          en: `Review the ${money(proposal.requirements.budget, currency)} plan for ${proposal.requirements.guests} guests before applying it.`,
          hinglish: `${proposal.requirements.guests} guests ke liye ${money(proposal.requirements.budget, currency)} ka plan apply karne se pehle review karein.`,
          hi: `${proposal.requirements.guests} मेहमानों का ${money(proposal.requirements.budget, currency)} का प्रस्ताव लागू करने से पहले देखें।`,
        }),
      };
    }

    case "get_event_summary": {
      const matches = call.args.eventName
        ? rt.events.filter(e => norm(e.name).includes(norm(call.args.eventName!)) || norm(call.args.eventName!).includes(norm(e.name)))
        : [];
      if (call.args.eventName && matches.length > 1) {
        return blockedResult({
          steps,
          clarificationChoices: matches.slice(0, 5).map(e => e.name),
          guardrailChecks: [{id: "event-match", label: "Event match", status: "blocked", detail: `Multiple events matched "${call.args.eventName}".`}],
          reply: `Multiple events match "${call.args.eventName}"; which one should I summarize?`,
        });
      }
      const target = call.args.eventName ? matches[0] : current;
      if (!target) {
        if (!rt.events.length) {
          return {
            ok: true,
            status: "completed",
            steps,
            clarificationField: "type",
            clarificationChoices: quickChoicesForField("type"),
            reply: "No saved events yet—what type of event would you like to create?",
          };
        }
        return {
          ok: true,
          status: "completed",
          steps,
          clarificationChoices: rt.events.slice(0, 5).map(e => e.name),
          reply: `You have ${rt.events.length} saved events: ${rt.events.slice(0, 5).map(e => e.name).join(", ")}. Which event would you like to open?`,
        };
      }
      const currency = target.plan.requirements.currency;
      const spent = target.expenses.reduce((sum, e) => sum + e.amount, 0);
      const remaining = target.plan.requirements.budget - spent;
      const done = target.plan.checklist.items.filter(t => t.completed).length;
      const totalTasks = target.plan.checklist.items.length;
      steps.push(`Computed live summary for ${target.name}`);
      return {
        ok: true,
        status: "completed",
        steps,
        reply: sayInLanguage(lang, {
          en: `${target.name} (${target.plan.requirements.type} on ${target.plan.requirements.date}) for ${target.plan.requirements.guests} guests. Budget: ${money(target.plan.requirements.budget, currency)}, spent: ${money(spent, currency)}, remaining: ${money(remaining, currency)}. Tasks: ${done}/${totalTasks} complete.`,
          hinglish: `${target.name}: ${target.plan.requirements.guests} guests, budget ${money(target.plan.requirements.budget, currency)}, kharch ${money(spent, currency)}, bacha ${money(remaining, currency)}. ${done}/${totalTasks} tasks complete hain.`,
          hi: `${target.name}: ${target.plan.requirements.guests} मेहमान, कुल बजट ${money(target.plan.requirements.budget, currency)}, खर्च ${money(spent, currency)}, शेष ${money(remaining, currency)}। ${totalTasks} में से ${done} कार्य पूरे हैं।`,
        }),
      };
    }

    case "get_pending_tasks": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to check pending tasks."};
      maybeNavigate(rt, "Checklist");
      const today = localDate();
      const pending = current.plan.checklist.items.filter(t => {
        if (t.completed) return false;
        if (call.args.filter === "high") return t.priority === "high";
        if (call.args.filter === "overdue") return t.deadline.slice(0, 10) < today;
        return true;
      });
      steps.push(`Found ${pending.length} pending tasks`);
      return {
        ok: true,
        status: "completed",
        steps,
        reply: pending.length
          ? sayInLanguage(lang, {
              en: `${pending.length} tasks remaining: ${pending.slice(0, 4).map(t => t.title).join(", ")}${pending.length > 4 ? "..." : ""}.`,
              hinglish: `${pending.length} tasks bache hain: ${pending.slice(0, 4).map(t => t.title).join(", ")}.`,
              hi: `${pending.length} कार्य शेष हैं: ${pending.slice(0, 4).map(t => t.title).join(", ")}।`,
            })
          : sayInLanguage(lang, {
              en: "All checklist tasks are complete!",
              hinglish: "Sabhi checklist tasks poore ho chuke hain!",
              hi: "सभी चेकलिस्ट कार्य पूरे हो चुके हैं!",
            }),
      };
    }

    case "export_event_plan": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to export its plan."};
      if (call.args.format === "print") {
        steps.push("Opening print / PDF view");
        window.print();
        return {ok: true, status: "completed", steps, reply: `Opened print view for ${current.name}.`};
      }
      steps.push("Generating JSON export");
      exportEvent(current);
      return {ok: true, status: "completed", steps, reply: `Exported ${current.name} as JSON.`};
    }
  }
}

export function buildContextSnapshot(params: {
  currentPath: string;
  currentScreen: "new" | "events" | "dashboard" | "example";
  activeTab: Tab;
  events: LocalEvent[];
  activeEvent?: LocalEvent;
  draft?: Partial<Requirements>;
  pendingConfirmation?: PendingConfirmation;
  hasActiveProposal: boolean;
  undoEntry?: UndoEntry;
  lastModifiedSection?: string;
  lastModifiedCategory?: string;
}) {
  const active = params.activeEvent;
  const spentMinor = active ? active.expenses.reduce((s, e) => s + e.amount, 0) : 0;
  return {
    currentPath: params.currentPath,
    currentScreen: params.currentScreen,
    activeTab: params.activeTab,
    today: localDate(),
    hasPendingConfirmation: !!params.pendingConfirmation,
    pendingConfirmationText: params.pendingConfirmation?.message,
    hasActiveProposal: params.hasActiveProposal,
    undoAvailableLabel: params.undoEntry?.label,
    lastModifiedSection: params.lastModifiedSection,
    lastModifiedCategory: params.lastModifiedCategory,
    draft: params.draft as Record<string, unknown> | undefined,
    savedEvents: params.events.slice(0, 20).map(e => ({
      id: e.id,
      name: e.name,
      type: e.plan.requirements.type,
      date: e.plan.requirements.date,
      guests: e.plan.requirements.guests,
      budgetMajor: e.plan.requirements.budget / 100,
      currency: e.plan.requirements.currency,
    })),
    ...(active ? {
      activeEvent: {
        id: active.id,
        name: active.name,
        type: active.plan.requirements.type,
        date: active.plan.requirements.date,
        guests: active.plan.requirements.guests,
        budgetMajor: active.plan.requirements.budget / 100,
        currency: active.plan.requirements.currency,
        status: active.plan.status,
        spentMajor: spentMinor / 100,
        remainingMajor: (active.plan.requirements.budget - spentMinor) / 100,
        categories: active.plan.budget.categories.map(c => ({
          id: c.id,
          name: c.name,
          totalMajor: c.total / 100,
          spentMajor: active.expenses.filter(e => e.categoryId === c.id).reduce((s, e) => s + e.amount, 0) / 100,
          contingency: c.contingency,
        })),
        schedule: active.plan.schedule.items.map(s => ({
          id: s.id, title: s.title, start: s.start, end: s.end, phase: s.phase, resource: s.resource, locked: s.locked,
        })),
        tasks: active.plan.checklist.items.map(t => ({
          id: t.id, title: t.title, category: t.category, deadline: t.deadline, priority: t.priority, completed: t.completed, locked: t.locked,
        })),
        issueCount: active.plan.validationIssues.length + active.plan.audit.issues.length,
      },
    } : {}),
  };
}

export { replacePlan };
