import { Type, type FunctionDeclaration } from "@google/genai";
import { z } from "zod";
import { currencies, eventTypes } from "../utils/format";

export const AssistantLanguage = z.enum(["en", "hi", "hinglish", "mr", "kn", "other"]);
export type AssistantLanguage = z.infer<typeof AssistantLanguage>;

export const ToolSchemas = {
  create_event: z.object({
    type: z.enum(eventTypes).optional(),
    date: z.string().trim().max(40).optional(),
    guests: z.number().finite().optional(),
    budget: z.number().finite().optional(),
    currency: z.enum(currencies).optional(),
    name: z.string().trim().max(100).optional(),
    location: z.string().trim().max(160).optional(),
    details: z.string().trim().max(600).optional(),
    start: z.string().trim().max(20).optional(),
    end: z.string().trim().max(20).optional(),
    setting: z.enum(["", "indoor", "outdoor"]).optional(),
    priorities: z.string().trim().max(600).optional(),
    dietary: z.string().trim().max(600).optional(),
    accessibility: z.string().trim().max(600).optional(),
    confirmed: z.boolean().optional(),
  }),
  navigate_to_page: z.object({
    target: z.enum(["new", "events", "example", "overview", "budget", "schedule", "checklist", "risks", "vendors", "what_if"]),
    eventName: z.string().trim().max(100).optional(),
  }),
  update_event_details: z.object({
    name: z.string().trim().max(100).optional(),
    location: z.string().trim().max(160).optional(),
    details: z.string().trim().max(600).optional(),
    priorities: z.string().trim().max(600).optional(),
    dietary: z.string().trim().max(600).optional(),
    accessibility: z.string().trim().max(600).optional(),
    setting: z.enum(["", "indoor", "outdoor"]).optional(),
    start: z.string().trim().max(20).optional(),
    end: z.string().trim().max(20).optional(),
    date: z.string().trim().max(40).optional(),
    guests: z.number().finite().optional(),
    confirmed: z.boolean().optional(),
  }),
  update_budget: z.object({
    mode: z.enum(["increase", "decrease", "set"]),
    categoryName: z.string().trim().max(160).optional(),
    amount: z.number().finite(),
    isPercentage: z.boolean().optional(),
    confirmed: z.boolean().optional(),
  }),
  add_expense: z.object({
    name: z.string().trim().min(1).max(160),
    amount: z.number().positive().max(1_000_000_000),
    categoryName: z.string().trim().max(160).optional(),
    date: z.string().trim().max(40).optional(),
    confirmed: z.boolean().optional(),
  }),
  redistribute_budget: z.object({
    fromCategory: z.string().trim().min(1).max(160),
    toCategory: z.string().trim().min(1).max(160),
    amount: z.number().positive().max(1_000_000_000),
    confirmed: z.boolean().optional(),
  }),
  add_task: z.object({
    title: z.string().trim().min(1).max(160),
    category: z.string().trim().max(160).optional(),
    deadline: z.string().trim().max(40).optional(),
    priority: z.enum(["low", "medium", "high"]).optional(),
    activityTitle: z.string().trim().max(160).optional(),
    confirmed: z.boolean().optional(),
  }),
  complete_task: z.object({
    taskTitle: z.string().trim().min(1).max(160),
    completed: z.boolean().default(true),
  }),
  delete_task: z.object({
    taskTitle: z.string().trim().min(1).max(160),
    confirmed: z.boolean().optional(),
  }),
  update_schedule: z.object({
    action: z.enum(["add", "update", "delete", "lock", "unlock"]),
    title: z.string().trim().min(1).max(160),
    start: z.string().trim().max(40).optional(),
    end: z.string().trim().max(40).optional(),
    phase: z.enum(["setup", "event", "cleanup"]).optional(),
    resource: z.string().trim().max(160).optional(),
    exclusive: z.boolean().optional(),
    capacity: z.number().finite().optional(),
    notes: z.string().trim().max(800).optional(),
    confirmed: z.boolean().optional(),
  }),
  detect_conflicts: z.object({
    scope: z.enum(["all", "budget", "schedule", "checklist"]).default("all"),
  }),
  replan_event: z.object({
    guests: z.number().finite().optional(),
    budget: z.number().finite().optional(),
    isBudgetPercentageChange: z.number().finite().optional(),
    date: z.string().trim().max(40).optional(),
    setting: z.enum(["", "indoor", "outdoor"]).optional(),
    priorities: z.string().trim().max(600).optional(),
    location: z.string().trim().max(160).optional(),
    details: z.string().trim().max(600).optional(),
    dietary: z.string().trim().max(600).optional(),
    accessibility: z.string().trim().max(600).optional(),
    start: z.string().trim().max(20).optional(), end: z.string().trim().max(20).optional(),
    request: z.string().trim().min(1).max(1000),
    confirmed: z.boolean().optional(),
  }),
  get_event_summary: z.object({
    eventName: z.string().trim().max(100).optional(),
  }),
  get_pending_tasks: z.object({
    filter: z.enum(["all", "high", "overdue"]).default("all"),
  }),
  export_event_plan: z.object({
    format: z.enum(["json", "print"]).default("json"),
  }),
  undo_last_change: z.object({
    steps: z.number().int().min(1).max(5).default(1),
  }),
  confirm_pending_action: z.object({
    decision: z.enum(["confirm", "cancel"]),
    budget: z.number().finite().optional(),
  }),
} as const;

export type ToolName = keyof typeof ToolSchemas;
export type ParsedToolCall = {
  [K in ToolName]: {name: K; args: z.infer<typeof ToolSchemas[K]>};
}[ToolName];

export const TOOL_PURPOSE_LABELS: Record<ToolName, string> = {
  create_event: "Creating and planning event",
  navigate_to_page: "Navigating workspace",
  update_event_details: "Updating event details",
  update_budget: "Updating budget allocation",
  add_expense: "Recording actual expense",
  redistribute_budget: "Redistributing budget across categories",
  add_task: "Adding preparation task",
  complete_task: "Updating checklist task status",
  delete_task: "Deleting checklist task",
  update_schedule: "Updating day-of schedule",
  detect_conflicts: "Auditing plan conflicts and budget health",
  replan_event: "Running multi-agent What-If replan",
  get_event_summary: "Summarizing active event",
  get_pending_tasks: "Checking remaining checklist tasks",
  export_event_plan: "Exporting event plan",
  undo_last_change: "Reverting last modification",
  confirm_pending_action: "Processing confirmation",
};

export const AssistantContextSnapshot = z.object({
  currentPath: z.string().max(100),
  currentScreen: z.enum(["new", "events", "dashboard", "example"]),
  activeTab: z.string().max(40),
  today: z.iso.date(),
  hasPendingConfirmation: z.boolean().default(false),
  pendingConfirmationText: z.string().max(300).optional(),
  hasActiveProposal: z.boolean().default(false),
  undoAvailableLabel: z.string().max(200).optional(),
  lastModifiedSection: z.string().max(80).optional(),
  lastModifiedCategory: z.string().max(160).optional(),
  draft: z.record(z.string(), z.unknown()).optional(),
  savedEvents: z.array(z.object({
    id: z.string(),
    name: z.string(),
    type: z.string(),
    date: z.string(),
    guests: z.number(),
    budgetMajor: z.number(),
    currency: z.string(),
  })).max(30),
  activeEvent: z.object({
    id: z.string(),
    name: z.string(),
    type: z.string(),
    date: z.string(),
    guests: z.number(),
    budgetMajor: z.number(),
    currency: z.string(),
    status: z.string(),
    spentMajor: z.number(),
    remainingMajor: z.number(),
    categories: z.array(z.object({id: z.string(), name: z.string(), totalMajor: z.number(), spentMajor: z.number(), contingency: z.boolean()})),
    schedule: z.array(z.object({id: z.string(), title: z.string(), start: z.string(), end: z.string(), phase: z.string(), resource: z.string(), locked: z.boolean()})),
    tasks: z.array(z.object({id: z.string(), title: z.string(), category: z.string(), deadline: z.string(), priority: z.string(), completed: z.boolean(), locked: z.boolean()})),
    issueCount: z.number(),
  }).optional(),
});
export type AssistantContextSnapshot = z.infer<typeof AssistantContextSnapshot>;

const toolSpecs: Array<{
  name: ToolName;
  description: string;
  properties: Record<string, {type: "string" | "number" | "integer" | "boolean"; description: string; enum?: readonly string[]}>;
  required?: string[];
}> = [
  {
    name: "create_event",
    description: "Create a new event or update the new-event draft and trigger the 3-agent planner (Mastermind, Workhorse, Devil's Advocate) when type, date, guests, and budget are known. Budget must be in major currency units (e.g. 50000 for 50,000 INR).",
    properties: {
      type: {type: "string", description: "Event type", enum: eventTypes},
      date: {type: "string", description: "Event date in YYYY-MM-DD (convert relative dates like tomorrow or kal using context.today)"},
      guests: {type: "integer", description: "Number of guests"},
      budget: {type: "number", description: "Total budget in major currency units (e.g., 50000 for 50,000 rupees or 5 lakh = 500000)"},
      currency: {type: "string", description: "3-letter currency code", enum: currencies},
      name: {type: "string", description: "Optional event name"},
      location: {type: "string", description: "Optional city or venue"},
      details: {type: "string", description: "Optional event-specific preferences"},
      start: {type: "string", description: "Optional start time HH:mm"},
      end: {type: "string", description: "Optional end time HH:mm"},
      setting: {type: "string", description: "Venue setting", enum: ["", "indoor", "outdoor"]},
      priorities: {type: "string", description: "Priority requirements"},
      dietary: {type: "string", description: "Dietary requirements"},
      accessibility: {type: "string", description: "Accessibility requirements"},
    },
  },
  {
    name: "navigate_to_page",
    description: "Navigate to a workspace screen, dashboard tab, or open a saved event by name.",
    properties: {
      target: {type: "string", description: "Destination screen or section", enum: ["new", "events", "example", "overview", "budget", "schedule", "checklist", "risks", "vendors", "what_if"]},
      eventName: {type: "string", description: "Saved event name to open if user asks to open a specific saved event"},
    },
    required: ["target"],
  },
  {
    name: "update_event_details",
    description: "Update metadata details (name, location, details, priorities, dietary, accessibility, setting, start/end times) on the active event without a full replan.",
    properties: {
      name: {type: "string", description: "Updated event name"},
      location: {type: "string", description: "Updated city or venue"},
      details: {type: "string", description: "Updated details"},
      priorities: {type: "string", description: "Updated priorities"},
      dietary: {type: "string", description: "Updated dietary needs"},
      accessibility: {type: "string", description: "Updated accessibility needs"},
      setting: {type: "string", description: "Venue setting", enum: ["", "indoor", "outdoor"]},
      start: {type: "string", description: "Start time HH:mm"},
      end: {type: "string", description: "End time HH:mm"},
    },
  },
  {
    name: "update_budget",
    description: "Increase, decrease, or set either a specific budget category allocation or the total event budget. Use major currency units (e.g. 5000 for ₹5,000), or set isPercentage=true for percentage adjustments (e.g. 'reduce by 20 percent').",
    properties: {
      mode: {type: "string", description: "Adjustment mode", enum: ["increase", "decrease", "set"]},
      categoryName: {type: "string", description: "Category name (omit to adjust total event budget / context lastModifiedCategory)"},
      amount: {type: "number", description: "Amount in major units or percentage value when isPercentage=true"},
      isPercentage: {type: "boolean", description: "True if amount is a percentage (e.g. 20 for 20%)"},
    },
    required: ["mode", "amount"],
  },
  {
    name: "add_expense",
    description: "Record an actual expense on the active event in major currency units.",
    properties: {
      name: {type: "string", description: "Expense description (e.g. 'Caterer deposit')"},
      amount: {type: "number", description: "Expense amount in major currency units"},
      categoryName: {type: "string", description: "Matching budget category name if specified"},
      date: {type: "string", description: "Expense date YYYY-MM-DD (defaults to today)"},
    },
    required: ["name", "amount"],
  },
  {
    name: "redistribute_budget",
    description: "Transfer budget funds from one category to another while keeping total event budget unchanged (e.g. 'Food ka budget 5000 badhao aur decoration ka kam karo').",
    properties: {
      fromCategory: {type: "string", description: "Source category to reduce"},
      toCategory: {type: "string", description: "Destination category to increase"},
      amount: {type: "number", description: "Amount to transfer in major currency units"},
    },
    required: ["fromCategory", "toCategory", "amount"],
  },
  {
    name: "add_task",
    description: "Add a preparation checklist task to the active event.",
    properties: {
      title: {type: "string", description: "Task title"},
      category: {type: "string", description: "Task category"},
      deadline: {type: "string", description: "Deadline in YYYY-MM-DD or YYYY-MM-DDTHH:mm"},
      priority: {type: "string", description: "Task priority", enum: ["low", "medium", "high"]},
      activityTitle: {type: "string", description: "Optional related schedule activity title"},
    },
    required: ["title"],
  },
  {
    name: "complete_task",
    description: "Mark a checklist task as completed or reopen it.",
    properties: {
      taskTitle: {type: "string", description: "Title or partial match of the checklist task"},
      completed: {type: "boolean", description: "True to mark complete, false to reopen"},
    },
    required: ["taskTitle"],
  },
  {
    name: "delete_task",
    description: "Delete a checklist task. Destructive action—only set confirmed=true when the user explicitly confirms deletion.",
    properties: {
      taskTitle: {type: "string", description: "Title or partial match of task to delete"},
      confirmed: {type: "boolean", description: "Set true only if user explicitly confirmed deletion"},
    },
    required: ["taskTitle"],
  },
  {
    name: "update_schedule",
    description: "Add, update, lock, unlock, or delete an activity in the day-of schedule.",
    properties: {
      action: {type: "string", description: "Schedule edit operation", enum: ["add", "update", "delete", "lock", "unlock"]},
      title: {type: "string", description: "Activity title"},
      start: {type: "string", description: "Start time HH:mm or YYYY-MM-DDTHH:mm (only when explicitly stated by user)"},
      end: {type: "string", description: "End time HH:mm or YYYY-MM-DDTHH:mm (only when explicitly stated by user)"},
      phase: {type: "string", description: "Schedule phase", enum: ["setup", "event", "cleanup"]},
      resource: {type: "string", description: "Shared room or resource name"},
      exclusive: {type: "boolean", description: "Whether activity exclusively reserves the resource"},
      capacity: {type: "integer", description: "Guest capacity"},
      notes: {type: "string", description: "Activity notes"},
      confirmed: {type: "boolean", description: "Set true only if user explicitly confirmed deleting an activity"},
    },
    required: ["action", "title"],
  },
  {
    name: "detect_conflicts",
    description: "Validate the current event plan and expenses for budget overruns, schedule overlaps, capacity mismatches, invalid deadlines, or unresolved risks.",
    properties: {
      scope: {type: "string", description: "Check scope", enum: ["all", "budget", "schedule", "checklist"]},
    },
  },
  {
    name: "replan_event",
    description: "Trigger the 3-agent What-If workflow (Mastermind, Workhorse, Devil's Advocate) for structural changes like changing guest count, total budget, event date, venue setting, timing, dietary/accessibility needs or unexpected disruptions (rain, cancellation, delays).",
    properties: {
      guests: {type: "integer", description: "New guest count"},
      budget: {type: "number", description: "New total budget in major currency units"},
      isBudgetPercentageChange: {type: "number", description: "Percentage change to current budget (e.g. -20 to reduce by 20 percent, +15 to increase by 15 percent)"},
      date: {type: "string", description: "New event date YYYY-MM-DD"},
      setting: {type: "string", description: "New venue setting", enum: ["", "indoor", "outdoor"]},
      priorities: {type: "string", description: "Updated priorities"},
      location: {type: "string", description: "New venue or location"},
      details: {type: "string", description: "Updated event details"},
      dietary: {type: "string", description: "New dietary constraints"},
      accessibility: {type: "string", description: "New accessibility constraints"},
      start: {type: "string", description: "New venue-local start time HH:mm"},
      end: {type: "string", description: "New venue-local end time HH:mm"},
      request: {type: "string", description: "Natural language summary of the What-If scenario including unexpected disruptions"},
    },
    required: ["request"],
  },
  {
    name: "get_event_summary",
    description: "Get a concise summary of the active event (or list saved events if none selected), including budget, spending, guest count, and status.",
    properties: {
      eventName: {type: "string", description: "Optional event name to inspect"},
    },
  },
  {
    name: "get_pending_tasks",
    description: "Retrieve incomplete checklist tasks for the active event and navigate to Checklist.",
    properties: {
      filter: {type: "string", description: "Task filter", enum: ["all", "high", "overdue"]},
    },
  },
  {
    name: "export_event_plan",
    description: "Export the active event plan as JSON download or open Print/PDF view.",
    properties: {
      format: {type: "string", description: "Export format", enum: ["json", "print"]},
    },
  },
  {
    name: "undo_last_change",
    description: "Revert the most recent modification made to the active event.",
    properties: {
      steps: {type: "integer", description: "Number of undo steps (default 1)"},
    },
  },
  {
    name: "confirm_pending_action",
    description: "Confirm or cancel a pending confirmation prompt or active What-If replan proposal.",
    properties: {
      decision: {type: "string", description: "User decision", enum: ["confirm", "cancel"]},
    },
    required: ["decision"],
  },
];

const geminiTypeMap = {
  string: Type.STRING,
  number: Type.NUMBER,
  integer: Type.INTEGER,
  boolean: Type.BOOLEAN,
} as const;

export function geminiFunctionDeclarations(): FunctionDeclaration[] {
  return toolSpecs.map(spec => ({
    name: spec.name,
    description: spec.description,
    parameters: {
      type: Type.OBJECT,
      properties: Object.fromEntries(
        Object.entries(spec.properties).map(([key, prop]) => [
          key,
          {
            type: geminiTypeMap[prop.type],
            description: prop.description,
            ...(prop.enum ? {enum: [...prop.enum]} : {}),
          },
        ]),
      ),
      ...(spec.required ? {required: spec.required} : {}),
    },
  }));
}

export function groqToolDefinitions() {
  return toolSpecs.map(spec => ({
    type: "function" as const,
    function: {
      name: spec.name,
      description: spec.description,
      parameters: {
        type: "object",
        properties: Object.fromEntries(
          Object.entries(spec.properties).map(([key, prop]) => [
            key,
            {
              type: prop.type,
              description: prop.description,
              ...(prop.enum ? {enum: [...prop.enum]} : {}),
            },
          ]),
        ),
        ...(spec.required ? {required: spec.required} : {}),
      },
    },
  }));
}

export function validateToolCall(name: string, rawArgs: unknown): ParsedToolCall | null {
  if (!(name in ToolSchemas)) return null;
  const typedName = name as ToolName;
  const parsed = ToolSchemas[typedName].safeParse(rawArgs ?? {});
  if (!parsed.success) return null;
  if (typedName === "update_budget" || typedName === "replan_event") {
    return {name: typedName, args: {...parsed.data, confirmed: undefined}} as ParsedToolCall;
  }
  return {name: typedName, args: parsed.data} as ParsedToolCall;
}
