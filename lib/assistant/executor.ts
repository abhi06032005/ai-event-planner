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
import { validatePlan } from "../validation/plan";
import { spokenDate, spokenTime } from "../voice/interpret";

export type ToolStepStatus = "running" | "completed" | "failed" | "awaiting-confirmation";

export type ToolExecutionRecord = {
  id: string;
  toolName: ToolName;
  purpose: string;
  status: ToolStepStatus;
  steps: string[];
  before?: string;
  after?: string;
  highlightId?: string;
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

function resolveDateInput(raw: string | undefined, fallback: string) {
  if (!raw) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return spokenDate(raw, localDate()) || fallback;
}

function resolveTimeInput(raw: string | undefined, fallback: string) {
  if (!raw) return fallback;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return raw.slice(11);
  if (/^\d{2}:\d{2}$/.test(raw)) return raw;
  return spokenTime(raw) || fallback;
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
        rt.setPendingConfirmation(undefined);
        if (call.args.decision === "cancel") {
          steps.push("Cancelled pending confirmation");
          return {
            ok: true,
            status: "completed",
            steps,
            reply: sayInLanguage(lang, {
              en: "Cancelled. No changes were made.",
              hinglish: "Cancel kar diya. Koi change nahi kiya.",
              hi: "रद्द कर दिया गया है। कोई बदलाव नहीं किया गया।",
            }),
          };
        }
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
        steps.push("Opening recorded live example run");
        rt.navigateRoute("/example");
        return {
          ok: true,
          status: "completed",
          steps,
          reply: sayInLanguage(lang, {
            en: "Opened the recorded Signal & Spark Hackathon example run.",
            hinglish: "Example planning run khol diya hai.",
            hi: "उदाहरण प्लानिंग रन खोल दिया गया है।",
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
            reply: `Multiple events match "${eventName}". Please pick one on screen.`,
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
          reply: sayInLanguage(lang, {
            en: "You have no active event yet. Tell me the event type, date, guests, and budget to create one.",
            hinglish: "Abhi koi active event nahi hai. Pehle event type, date, guests aur budget batayein.",
            hi: "अभी कोई सक्रिय इवेंट नहीं है। पहले इवेंट का प्रकार, तारीख, मेहमान और बजट बताएं।",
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
      const merged: Partial<Requirements> = {
        ...rt.draft,
        ...(call.args.type ? {type: call.args.type} : {}),
        ...(call.args.date ? {date: resolveDateInput(call.args.date, "")} : {}),
        ...(call.args.guests ? {guests: call.args.guests} : {}),
        ...(call.args.budget ? {budget: Math.round(call.args.budget * 100)} : {}),
        ...(call.args.currency ? {currency: call.args.currency} : {currency: rt.draft?.currency ?? "INR"}),
        ...(call.args.name ? {name: call.args.name} : {}),
        ...(call.args.location ? {location: call.args.location} : {}),
        ...(call.args.details ? {details: call.args.details} : {}),
        ...(call.args.start ? {start: resolveTimeInput(call.args.start, "")} : {}),
        ...(call.args.end ? {end: resolveTimeInput(call.args.end, "")} : {}),
        ...(call.args.setting !== undefined ? {setting: call.args.setting} : {}),
        ...(call.args.priorities ? {priorities: call.args.priorities} : {}),
        ...(call.args.dietary ? {dietary: call.args.dietary} : {}),
        ...(call.args.accessibility ? {accessibility: call.args.accessibility} : {}),
      };
      rt.selectEvent(undefined);
      rt.setScreen("new");
      rt.setDraft(merged);

      const missing: string[] = [];
      if (!merged.type) missing.push("event type");
      if (!merged.date) missing.push("date");
      if (!merged.guests) missing.push("guest count");
      if (!merged.budget) missing.push("budget");
      if (missing.length) {
        steps.push(`Captured partial event draft (waiting for ${missing.join(", ")})`);
        return {
          ok: true,
          status: "completed",
          steps,
          reply: sayInLanguage(lang, {
            en: `Got it. Please share the ${missing.join(" and ")} so I can run the planning crew.`,
            hinglish: `Theek hai! Plan banane ke liye ${missing.join(" aur ")} batayein.`,
            hi: `ठीक है। प्लान शुरू करने के लिए कृपया ${missing.join(" और ")} बताएं।`,
          }),
        };
      }
      const parsed = validRequirements(localDate()).safeParse(merged);
      if (!parsed.success) {
        steps.push("Validation check flagged event input");
        return {ok: false, status: "failed", steps, reply: parsed.error.issues[0].message};
      }
      steps.push("Dispatching Mastermind, Workhorse, and Devil's Advocate");
      const plan = await rt.generatePlan(parsed.data);
      if (!plan) {
        steps.push("Planning did not complete");
        return {
          ok: false,
          status: "failed",
          steps,
          reply: sayInLanguage(lang, {
            en: "Could not complete plan generation. Check the status notice for details.",
            hinglish: "Plan generate nahi ho paya. Screen par notice dekhein.",
            hi: "प्लान बनाना पूरा नहीं हो सका। कृपया स्क्रीन पर संदेश देखें।",
          }),
        };
      }
      rt.setDraft(undefined);
      steps.push(plan.status === "approved" ? "Plan audited and approved" : "Draft saved with review findings");
      return {
        ok: true,
        status: "completed",
        steps,
        after: `${plan.requirements.type} · ${plan.requirements.guests} guests · ${money(plan.requirements.budget, plan.requirements.currency)}`,
        reply: plan.status === "approved"
          ? sayInLanguage(lang, {
              en: `Created and approved your ${plan.requirements.type} plan for ${plan.requirements.guests} guests with a ${money(plan.requirements.budget, plan.requirements.currency)} budget.`,
              hinglish: `${plan.requirements.guests} mehmano ke liye ${money(plan.requirements.budget, plan.requirements.currency)} budget me ${plan.requirements.type} plan ban gaya aur Devil's Advocate ne approve kar diya!`,
              hi: `${plan.requirements.guests} मेहमानों के लिए ${money(plan.requirements.budget, plan.requirements.currency)} बजट में ${plan.requirements.type} प्लान तैयार और अनुमोदित हो गया है।`,
            })
          : sayInLanguage(lang, {
              en: `Created your ${plan.requirements.type} draft. Devil's Advocate flagged ${plan.validationIssues.length + plan.audit.issues.length} findings to review.`,
              hinglish: `${plan.requirements.type} plan taiyar hai, par Devil's Advocate ne ${plan.validationIssues.length + plan.audit.issues.length} points review ke liye mark kiye hain.`,
              hi: `${plan.requirements.type} प्लान तैयार है, लेकिन डेविल्स एडवोकेट ने समीक्षा के लिए ${plan.validationIssues.length + plan.audit.issues.length} बिंदु चिह्नित किए हैं।`,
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
        return {
          ok: false,
          status: "failed",
          steps,
          reply: sayInLanguage(lang, {
            en: `I couldn't uniquely match "${call.args.fromCategory}" and "${call.args.toCategory}". Available categories: ${names}.`,
            hinglish: `"${call.args.fromCategory}" aur "${call.args.toCategory}" clear match nahi hue. Maujood categories: ${names}.`,
            hi: `"${call.args.fromCategory}" और "${call.args.toCategory}" स्पष्ट रूप से नहीं मिले। उपलब्ध श्रेणियाँ: ${names}।`,
          }),
        };
      }
      const fromCat = fromMatches[0];
      const toCat = toMatches[0];
      if (fromCat.id === toCat.id) {
        return {ok: false, status: "failed", steps, reply: "Choose two different budget categories to redistribute funds."};
      }
      const deltaMinor = Math.round(call.args.amount * 100);
      const currency = current.plan.requirements.currency;
      if (deltaMinor <= 0 || fromCat.total < deltaMinor) {
        steps.push("Insufficient funds in source category");
        return {
          ok: false,
          status: "failed",
          steps,
          reply: sayInLanguage(lang, {
            en: `${fromCat.name} only has ${money(fromCat.total, currency)}, so I cannot reduce it by ${money(deltaMinor, currency)}.`,
            hinglish: `${fromCat.name} me sirf ${money(fromCat.total, currency)} hai, isliye ${money(deltaMinor, currency)} kam nahi kar sakte.`,
            hi: `${fromCat.name} में केवल ${money(fromCat.total, currency)} हैं, इसलिए ${money(deltaMinor, currency)} कम नहीं किए जा सकते।`,
          }),
        };
      }

      steps.push(`Moving ${money(deltaMinor, currency)} from ${fromCat.name} to ${toCat.name}`);
      const beforeSummary = `${toCat.name}: ${money(toCat.total, currency)} · ${fromCat.name}: ${money(fromCat.total, currency)}`;
      const updatedCategories = categories.map(cat => {
        if (cat.id === fromCat.id) return rebalanceCategoryItems(cat, cat.total - deltaMinor);
        if (cat.id === toCat.id) return rebalanceCategoryItems(cat, cat.total + deltaMinor);
        return cat;
      });
      const nextPlan: Plan = {...current.plan, budget: {categories: updatedCategories}};
      steps.push("Validating the revised budget");
      const validationIssues = validatePlan(nextPlan);
      if (validationIssues.some(issue => issue.section === "budget")) {
        return {ok: false, status: "failed", steps, reply: validationIssues[0].explanation};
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

      const newTo = updatedCategories.find(c => c.id === toCat.id)!;
      const newFrom = updatedCategories.find(c => c.id === fromCat.id)!;
      const afterSummary = `${toCat.name}: ${money(newTo.total, currency)} · ${fromCat.name}: ${money(newFrom.total, currency)}`;

      return {
        ok: true,
        status: "completed",
        steps,
        before: beforeSummary,
        after: afterSummary,
        highlightId,
        reply: sayInLanguage(lang, {
          en: `Moved ${money(deltaMinor, currency)} from ${fromCat.name} to ${toCat.name}. ${toCat.name} is now ${money(newTo.total, currency)} and ${fromCat.name} is ${money(newFrom.total, currency)}. Total budget remains ${money(current.plan.requirements.budget, currency)}.`,
          hinglish: `${toCat.name} ka budget ${money(deltaMinor, currency)} badhakar ${money(newTo.total, currency)} kar diya aur ${fromCat.name} ka ${money(newFrom.total, currency)} kar diya. Total budget ${money(current.plan.requirements.budget, currency)} par balanced hai.`,
          hi: `${toCat.name} का बजट ${money(deltaMinor, currency)} बढ़ाकर ${money(newTo.total, currency)} और ${fromCat.name} का ${money(newFrom.total, currency)} कर दिया गया है। कुल बजट ${money(current.plan.requirements.budget, currency)} पर संतुलित है।`,
        }),
      };
    }

    case "update_budget": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to update its budget."};
      const currency = current.plan.requirements.currency;
      const targetCategoryName = call.args.categoryName ?? rt.lastModifiedCategory;
      if (!targetCategoryName) {
        // Adjusting total budget triggers multi-agent replanning!
        const currentTotal = current.plan.requirements.budget;
        const deltaMinor = call.args.isPercentage
          ? Math.round((currentTotal * call.args.amount) / 100)
          : Math.round(call.args.amount * 100);
        const nextTotalMinor = call.args.mode === "increase"
          ? currentTotal + deltaMinor
          : call.args.mode === "decrease"
            ? currentTotal - deltaMinor
            : deltaMinor;
        if (nextTotalMinor <= 0) {
          return {ok: false, status: "failed", steps, reply: "The total budget must remain positive."};
        }
        return executeToolCall({
          name: "replan_event",
          args: {
            budget: nextTotalMinor / 100,
            request: `Update total budget to ${money(nextTotalMinor, currency)}.`,
          },
        }, lang, rt);
      }

      maybeNavigate(rt, "Budget");
      steps.push(`Locating ${targetCategoryName} category`);
      const matches = findMatchingCategories(current.plan.budget.categories, targetCategoryName);
      if (matches.length !== 1) {
        return {
          ok: false,
          status: "failed",
          steps,
          reply: `Couldn't uniquely match category "${targetCategoryName}". Available: ${current.plan.budget.categories.map(c => c.name).join(", ")}.`,
        };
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
        return {ok: false, status: "failed", steps, reply: `${target.name} cannot be negative.`};
      }
      const diff = nextCatTotal - target.total;
      const categories = current.plan.budget.categories;
      const reserve = categories.find(c => c.id !== target.id && c.contingency) ?? categories.find(c => c.id !== target.id);
      if (diff !== 0 && (!reserve || reserve.total - diff < 0)) {
        return {
          ok: false,
          status: "failed",
          steps,
          reply: sayInLanguage(lang, {
            en: `Changing ${target.name} to ${money(nextCatTotal, currency)} needs ${money(Math.abs(diff), currency)} from another category, and ${reserve?.name ?? "other categories"} cannot cover it.`,
            hinglish: `${target.name} ko ${money(nextCatTotal, currency)} karne ke liye ${money(Math.abs(diff), currency)} ki zaroorat hai, jo ${reserve?.name ?? "reserve"} me available nahi hai.`,
          }),
        };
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
      const matchedCat = call.args.categoryName
        ? findMatchingCategories(current.plan.budget.categories, call.args.categoryName)[0]
        : undefined;
      const amountMinor = Math.round(call.args.amount * 100);
      const parsed = Expense.safeParse({
        id: crypto.randomUUID(),
        name: call.args.name,
        categoryId: matchedCat?.id ?? null,
        amount: amountMinor,
        date: resolveDateInput(call.args.date, localDate()),
      });
      if (!parsed.success || current.expenses.length >= 250) {
        return {ok: false, status: "failed", steps, reply: "Enter a valid positive expense amount and check the 250 expense limit."};
      }
      const prevSpent = current.expenses.reduce((sum, e) => sum + e.amount, 0);
      const nextExpenses = [...current.expenses, parsed.data];
      const nextSpent = prevSpent + amountMinor;
      const currency = current.plan.requirements.currency;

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
      return {
        ok: true,
        status: "completed",
        steps,
        before: `Spent: ${money(prevSpent, currency)}`,
        after: `Spent: ${money(nextSpent, currency)}`,
        highlightId,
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
      const rawDate = resolveDateInput(call.args.deadline?.slice(0, 10), current.plan.requirements.date);
      const timePart = call.args.deadline?.includes("T") ? call.args.deadline.slice(11, 16) : "08:00";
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
      if (!item.success || current.plan.checklist.items.length >= 45) {
        return {ok: false, status: "failed", steps, reply: "The task deadline or checklist limit is invalid."};
      }
      const nextPlan: Plan = {...current.plan, checklist: {...current.plan.checklist, items: [...current.plan.checklist.items, item.data]}};
      const validationIssues = validatePlan(nextPlan, localDate());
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
        return {ok: false, status: "failed", steps, reply: `I couldn't find a checklist task matching "${call.args.taskTitle}".`};
      }
      if (matches.length > 1) {
        return {
          ok: false,
          status: "failed",
          steps,
          reply: `Multiple tasks match "${call.args.taskTitle}": ${matches.map(m => m.title).join(", ")}. Please say the specific title.`,
        };
      }
      const target = matches[0];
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
        return {
          ok: false,
          status: "failed",
          steps,
          reply: matches.length
            ? `Multiple tasks match "${call.args.taskTitle}". Specify the exact title.`
            : `Couldn't find task "${call.args.taskTitle}".`,
        };
      }
      const target = matches[0];
      if (!call.args.confirmed) {
        const prompt = sayInLanguage(lang, {
          en: `Confirm deleting task "${target.title}"? Say yes to confirm or cancel.`,
          hinglish: `Kya task "${target.title}" delete kar doon? Confirm ya cancel bolein.`,
          hi: `क्या आप कार्य "${target.title}" को हटाना चाहते हैं? पुष्टि करने के लिए हाँ या रद्द करें बोलें।`,
        });
        rt.setPendingConfirmation({message: prompt, toolCall: call});
        steps.push("Awaiting user confirmation for destructive delete");
        return {ok: true, status: "awaiting-confirmation", awaitingConfirmation: true, steps, reply: prompt};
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
        return {
          ok: false,
          status: "failed",
          steps,
          reply: matches.length > 1
            ? `Multiple schedule items match "${call.args.title}": ${matches.map(m => m.title).join(", ")}.`
            : `Couldn't find schedule activity "${call.args.title}".`,
        };
      }
      const existing = call.args.action === "add" ? undefined : matches[0];
      if (existing?.locked && (call.args.action === "update" || call.args.action === "delete")) {
        return {ok: false, status: "failed", steps, reply: "This activity is locked. Unlock it explicitly before editing or deleting it."};
      }
      if (call.args.action === "delete") {
        if (!existing) return {ok: false, status: "failed", steps, reply: "Activity not found."};
        if (!call.args.confirmed) {
          const prompt = `Confirm deleting schedule activity "${existing.title}"? Say yes or cancel.`;
          rt.setPendingConfirmation({message: prompt, toolCall: call});
          steps.push("Awaiting confirmation before deleting activity");
          return {ok: true, status: "awaiting-confirmation", awaitingConfirmation: true, steps, reply: prompt};
        }
        const nextItems = items.filter(i => i.id !== existing.id).map(i => ({...i, dependencies: i.dependencies.filter(d => d !== existing.id)}));
        const nextChecklist = {...current.plan.checklist, items: current.plan.checklist.items.map(t => t.activityId === existing.id ? {...t, activityId: null} : t)};
        const nextPlan: Plan = {...current.plan, schedule: {items: nextItems}, checklist: nextChecklist};
        const validationIssues = validatePlan(nextPlan);
        rt.pushUndo({label: `Delete activity "${existing.title}"`, previousEvent: current, previousTab: rt.activeTab, section: "schedule"});
        rt.saveEvent({...current, plan: {...nextPlan, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}});
        steps.push("Activity removed");
        return {ok: true, status: "completed", steps, reply: `Deleted activity "${existing.title}".`};
      }

      const startTime = resolveTimeInput(call.args.start, existing?.start.slice(11) ?? "12:00");
      const endTime = resolveTimeInput(call.args.end, existing?.end.slice(11) ?? "13:00");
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
        return {ok: false, status: "failed", steps, reply: "Check the activity start/end times and schedule limit."};
      }
      const nextItems = existing ? items.map(i => i.id === existing.id ? candidate.data : i) : [...items, candidate.data];
      const nextPlan: Plan = {...current.plan, schedule: {items: nextItems}};
      const validationIssues = validatePlan(nextPlan);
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
        reply: scheduleConflicts.length
          ? `Updated "${candidate.data.title}", but detected a schedule conflict: ${scheduleConflicts[0].explanation}`
          : `Updated "${candidate.data.title}" (${candidate.data.start.slice(11)}–${candidate.data.end.slice(11)}).`,
      };
    }

    case "update_event_details": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to update its details."};
      if (call.args.guests !== undefined || call.args.date !== undefined || call.args.location !== undefined ||
          call.args.details !== undefined || call.args.priorities !== undefined || call.args.dietary !== undefined ||
          call.args.accessibility !== undefined || call.args.setting !== undefined || call.args.start !== undefined || call.args.end !== undefined) {
        if (call.args.name && call.args.name !== current.name) return {ok: false, status: "failed", steps, reply: "Please rename the event separately so the replanning proposal preserves the correct event identity."};
        return executeToolCall({
          name: "replan_event",
          args: {
            ...(call.args.guests ? {guests: call.args.guests} : {}),
            ...(call.args.date ? {date: call.args.date} : {}),
            ...(call.args.setting !== undefined ? {setting: call.args.setting} : {}),
            ...(call.args.priorities !== undefined ? {priorities: call.args.priorities} : {}),
            ...(call.args.location !== undefined ? {location: call.args.location} : {}),
            ...(call.args.details !== undefined ? {details: call.args.details} : {}),
            ...(call.args.dietary !== undefined ? {dietary: call.args.dietary} : {}),
            ...(call.args.accessibility !== undefined ? {accessibility: call.args.accessibility} : {}),
            ...(call.args.start !== undefined ? {start: call.args.start} : {}),
            ...(call.args.end !== undefined ? {end: call.args.end} : {}),
            request: "Update event requirements and keep schedule, budget, vendors and preparation aligned.",
          },
        }, lang, rt);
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
        ...(call.args.start ? {start: resolveTimeInput(call.args.start, current.plan.requirements.start)} : {}),
        ...(call.args.end ? {end: resolveTimeInput(call.args.end, current.plan.requirements.end)} : {}),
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
        reply: `Updated details for ${call.args.name || current.name}.`,
      };
    }

    case "detect_conflicts": {
      if (!current) return {ok: false, status: "failed", steps, reply: "Open an event first to run conflict detection."};
      steps.push("Running deterministic validation and expense checks");
      const issues = validatePlan(current.plan, localDate());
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
      maybeNavigate(rt, "What If?");
      const baseBudgetMinor = current.plan.requirements.budget;
      let targetBudgetMinor: number | undefined;
      if (call.args.budget !== undefined) targetBudgetMinor = Math.round(call.args.budget * 100);
      else if (call.args.isBudgetPercentageChange !== undefined) {
        targetBudgetMinor = Math.max(100, Math.round(baseBudgetMinor * (1 + call.args.isBudgetPercentageChange / 100)));
      }
      const changes: Replan["changes"] = {
        ...(call.args.guests ? {guests: call.args.guests} : {}),
        ...(targetBudgetMinor !== undefined ? {budget: targetBudgetMinor} : {}),
        ...(call.args.date ? {date: resolveDateInput(call.args.date, current.plan.requirements.date)} : {}),
        ...(call.args.setting !== undefined ? {setting: call.args.setting} : {}),
        ...(call.args.priorities !== undefined ? {priorities: call.args.priorities} : {}),
        ...(call.args.location !== undefined ? {location: call.args.location} : {}),
        ...(call.args.details !== undefined ? {details: call.args.details} : {}),
        ...(call.args.dietary !== undefined ? {dietary: call.args.dietary} : {}),
        ...(call.args.accessibility !== undefined ? {accessibility: call.args.accessibility} : {}),
        ...(call.args.start !== undefined ? {start: call.args.start ? resolveTimeInput(call.args.start, current.plan.requirements.start) : ""} : {}),
        ...(call.args.end !== undefined ? {end: call.args.end ? resolveTimeInput(call.args.end, current.plan.requirements.end) : ""} : {}),
      };
      steps.push("Launching Mastermind, Workhorse, and Devil's Advocate for What-If replanning");
      const proposal = await rt.runReplan({
        previous: current.plan,
        expenses: current.expenses,
        changes,
        request: call.args.request,
        today: localDate(),
      });
      if (!proposal) {
        return {ok: false, status: "failed", steps, reply: "Could not complete the replanning proposal."};
      }
      const currency = proposal.requirements.currency;
      steps.push("Proposal ready — awaiting acceptance or cancellation");
      return {
        ok: true,
        status: "completed",
        steps,
        before: `${current.plan.requirements.guests} guests · ${money(current.plan.requirements.budget, currency)}`,
        after: `${proposal.requirements.guests} guests · ${money(proposal.requirements.budget, currency)}`,
        reply: sayInLanguage(lang, {
          en: `Replan proposal is ready (${proposal.requirements.guests} guests, ${money(proposal.requirements.budget, currency)}, status: ${proposal.status}). Completed tasks, locked commitments, and expenses are preserved. Say "accept changes" or "cancel".`,
          hinglish: `Naya proposal taiyar hai (${proposal.requirements.guests} guests, ${money(proposal.requirements.budget, currency)}). Completed tasks aur expenses safe hain. Apply karne ke liye "accept changes" ya "cancel" bolein.`,
          hi: `नया प्रस्ताव तैयार है (${proposal.requirements.guests} मेहमान, ${money(proposal.requirements.budget, currency)})। पूर्ण कार्य और खर्च सुरक्षित रखे गए हैं। लागू करने के लिए "accept changes" या "cancel" बोलें।`,
        }),
      };
    }

    case "get_event_summary": {
      const target = call.args.eventName
        ? rt.events.find(e => norm(e.name).includes(norm(call.args.eventName!)))
        : current;
      if (!target) {
        if (!rt.events.length) {
          return {ok: true, status: "completed", steps, reply: "No saved events yet. Tell me the event type, date, guests, and budget to create one."};
        }
        return {
          ok: true,
          status: "completed",
          steps,
          reply: `You have ${rt.events.length} saved events: ${rt.events.slice(0, 5).map(e => e.name).join(", ")}. Say open followed by an event name.`,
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
