import { z } from "zod";
import { currencies, eventTypes } from "../utils/format";

const title = z.string().trim().min(1).max(160);
const note = z.string().trim().min(1).max(800);
const input = z.string().trim().max(600).default("");
const id = z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/);
const ids = z.array(id).max(25);
const cost = z.number().int().min(0).max(100_000_000_000);
const guests = z.number({error: "Enter a whole number of guests."}).int("Enter a whole number of guests.")
  .min(1, "Enter at least one guest.").max(100_000, "Guest count must be 100,000 or fewer.");
const date = z.iso.date({error: "Enter a valid event date."});
const time = z.iso.time({precision: -1});
const datetime = z.iso.datetime({local: true, precision: -1}).refine(value => !value.endsWith("Z"), "Use the venue’s local time.");
export const section = z.enum(["budget", "schedule", "checklist"]);
export type Section = z.infer<typeof section>;
export const priority = z.enum(["low", "medium", "high"]);
const setting = z.enum(["", "indoor", "outdoor"]);

export const EventRequirements = z.object({
  type: z.enum(eventTypes, {error: "Choose an event type."}), date,
  budget: cost.min(1, "Enter a positive budget with at most two decimal places."),
  guests,
  currency: z.enum(currencies).default("INR"),
  name: z.string().max(100).default(""), location: z.string().max(160).default(""),
  start: z.union([time, z.literal("")]).default(""), end: z.union([time, z.literal("")]).default(""),
  setting: setting.default(""), priorities: input, dietary: input, accessibility: input,
  details: input, instructions: z.string().max(1000).default(""),
}).refine(value => !value.start || !value.end || value.start < value.end,
  {path: ["end"], message: "End time must be after start time."});

export function validRequirements(today: string) {
  return EventRequirements.refine(value => value.date >= today,
    {path: ["date"], message: "Choose today or a future event date."});
}

export const DelegatedTask = z.object({
  id, section, description: note, dependencies: ids, priority, constraints: z.array(note).max(8),
  acceptanceCriteria: z.array(note).min(1).max(8),
});

export const RiskItem = z.object({
  id, title, explanation: note, mitigation: note, severity: priority,
});

export const MastermindOutput = z.object({
  overview: note, assumptions: z.array(note).max(10), tasks: z.array(DelegatedTask).max(3),
  risks: z.array(RiskItem).max(10),
});

export const BudgetItem = z.object({id, name: title, cost});
export const BudgetCategory = z.object({
  id, name: title, total: cost, contingency: z.boolean(), items: z.array(BudgetItem).max(20),
});
export const ScheduleItem = z.object({
  id, title, start: datetime, end: datetime, phase: z.enum(["setup", "event", "cleanup"]),
  dependencies: ids, resource: title, exclusive: z.boolean(), capacity: guests.nullable(),
  notes: z.string().max(800), locked: z.boolean().default(false),
});
export const ChecklistItem = z.object({
  id, title, category: title, deadline: datetime, priority, dependencies: ids,
  activityId: id.nullable(), completed: z.boolean().default(false), locked: z.boolean().default(false),
});
export const VendorRequirement = z.object({
  id, name: title, quantity: title, requirements: note, questions: z.array(note).min(1).max(8),
});
export const BudgetOutput = z.object({categories: z.array(BudgetCategory).max(18)});
export const ScheduleOutput = z.object({items: z.array(ScheduleItem).max(28)});
export const ChecklistOutput = z.object({
  items: z.array(ChecklistItem).max(45), vendors: z.array(VendorRequirement).max(20),
  dietaryActions: z.array(title).max(12), accessibilityActions: z.array(title).max(12),
});
export const AuditIssue = z.object({
  section, severity: priority, affectedIds: ids, explanation: note, correction: note,
});
export const AuditResult = z.object({
  approved: z.boolean(), issues: z.array(AuditIssue).max(25), recommendations: z.array(note).max(10),
});
export const AgentActivity = z.object({
  agent: z.enum(["mastermind", "workhorse", "auditor"]),
  status: z.enum(["waiting", "working", "completed", "reviewing", "rejected", "revising", "failed"]),
  kind: z.enum(["workflow", "assigned", "started", "completed", "audit", "issue", "revision", "revised", "finalized"]),
  at: z.iso.datetime(), message: note, section: section.optional(),
});
const Revision = z.object({
  round: z.number().int().min(1).max(2), sections: z.array(section).max(3), issues: z.array(AuditIssue).max(100),
  changes: z.array(note).max(12),
});
export const EventPlan = z.object({
  requirements: EventRequirements, overview: note, assumptions: z.array(note).max(10),
  risks: z.array(RiskItem).max(10), tasks: z.array(DelegatedTask).max(3),
  budget: BudgetOutput, schedule: ScheduleOutput, checklist: ChecklistOutput,
  audit: AuditResult, validationIssues: z.array(AuditIssue).max(100), revisions: z.array(Revision).max(2),
  version: z.number().int().min(1), status: z.enum(["approved", "needs-review", "edited"]),
  createdAt: z.iso.datetime(),
});
export const Expense = z.object({id, name: title, categoryId: id.nullable(), amount: cost.min(1), date});
export const ReplanRequest = z.object({
  previous: EventPlan, expenses: z.array(Expense).max(250),
  changes: z.object({guests: guests.optional(), budget: cost.min(1).optional(), date: date.optional(),
    setting: setting.optional(), priorities: input.optional(), location: z.string().trim().max(160).optional(),
    details: input.optional(), dietary: input.optional(), accessibility: input.optional(),
    start: z.union([time, z.literal("")]).optional(), end: z.union([time, z.literal("")]).optional()}),
  request: z.string().trim().max(1000), today: date, asOf: datetime.optional(),
}).refine(value => value.request || Object.keys(value.changes).length, "Describe what you’d like to change.");

export const GenerateRequest = z.object({requirements: EventRequirements, today: date});
export type Requirements = z.infer<typeof EventRequirements>;
export type Plan = z.infer<typeof EventPlan>;
export type Issue = z.infer<typeof AuditIssue>;
export type Activity = z.infer<typeof AgentActivity>;
export type Replan = z.infer<typeof ReplanRequest>;
export type RecordedExpense = z.infer<typeof Expense>;
export type Task = z.infer<typeof DelegatedTask>;
export type Sections = Pick<Plan, Section>;

export type PartialSectionUpdate =
  | {section: "brief"; data: {requirements: Requirements; overview: string; assumptions: string[]; risks: Plan["risks"]; tasks: Plan["tasks"]}}
  | {section: "budget"; data: Plan["budget"]}
  | {section: "schedule"; data: Plan["schedule"]}
  | {section: "checklist"; data: Plan["checklist"]}
  | {section: "audit"; data: {audit: Plan["audit"]; validationIssues: Plan["validationIssues"]; status: Plan["status"]}};

export type StreamEvent =
  | {type: "activity"; activity: Activity}
  | {type: "partial"; partial: PartialSectionUpdate}
  | {type: "result"; plan: Plan}
  | {type: "error"; message: string};

