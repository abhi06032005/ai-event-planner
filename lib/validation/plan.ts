import { z } from "zod";
import type { Issue, Plan, Section } from "../schemas/plan";
import { money } from "../utils/format";

export const MAX_GUESTS = 100_000;
export const MAX_BUDGET_MAJOR = 1_000_000_000;
export const MAX_BUDGET_MINOR = 100_000_000_000;

const isoDateSchema = z.iso.date();

/** Returns true only for valid YYYY-MM-DD calendar dates (e.g. rejects Feb 30). */
export function isValidCalendarDate(value: string): boolean {
  return isoDateSchema.safeParse(value).success;
}

/** Realistic per-guest spend bounds in integer minor units for soft feasibility guardrails. */
export function perGuestSpendBounds(currency: string): {minMinor: number; maxMinor: number} {
  if (currency === "INR") return {minMinor: 15_000, maxMinor: 25_000_000};
  if (currency === "AED") return {minMinor: 1_500, maxMinor: 2_500_000};
  return {minMinor: 500, maxMinor: 500_000};
}

/** Evaluates per-guest budget realism without blocking legitimate edge plans once confirmed. */
export function evaluatePerGuestSpend(budgetMinor: number, guests: number, currency: string) {
  const safeGuests = Math.max(1, guests);
  const perGuestMinor = Math.round(budgetMinor / safeGuests);
  const {minMinor, maxMinor} = perGuestSpendBounds(currency);
  if (perGuestMinor < minMinor) {
    return {
      status: "warning" as const,
      perGuestMinor,
      detail: `${money(perGuestMinor, currency)}/guest across ${guests.toLocaleString()} guests is below the typical ${money(minMinor, currency)}/guest minimum.`,
    };
  }
  if (perGuestMinor > maxMinor) {
    return {
      status: "warning" as const,
      perGuestMinor,
      detail: `${money(perGuestMinor, currency)}/guest across ${guests.toLocaleString()} guests exceeds the typical ${money(maxMinor, currency)}/guest cap.`,
    };
  }
  return {
    status: "passed" as const,
    perGuestMinor,
    detail: `${money(perGuestMinor, currency)}/guest across ${guests.toLocaleString()} guests is within realistic bounds.`,
  };
}

type Node = {id: string; dependencies: string[]};
export function dependencyErrors(nodes: Node[]) {
  const lookup = new Map(nodes.map(node => [node.id, node]));
  const visiting = new Set<string>();
  const finished = new Set<string>();
  const failures = new Set<string>();
  function visit(node: Node) {
    if (visiting.has(node.id)) { failures.add(node.id); return; }
    if (finished.has(node.id)) return;
    visiting.add(node.id);
    for (const dependency of node.dependencies) {
      const target = lookup.get(dependency);
      if (!target || visiting.has(dependency)) failures.add(node.id);
      else visit(target);
    }
    visiting.delete(node.id);
    finished.add(node.id);
  }
  for (const node of nodes) visit(node);
  return failures;
}

export function validatePlan(plan: Pick<Plan, "requirements" | "budget" | "schedule" | "checklist">, today?: string, elapsedIds: ReadonlySet<string> = new Set()) {
  const issues: Issue[] = [];
  const issue = (section: Section, affectedIds: string[], explanation: string, correction: string) => {
    if (issues.length < 100) issues.push({ section, affectedIds, explanation, correction, severity: "high" });
  };
  const { requirements, budget, schedule, checklist } = plan;
  if (requirements.start && requirements.end && requirements.start >= requirements.end) {
    issue("schedule", [], "Event end time must be after start time.", "Set an end time after the start time.");
  }
  if (!budget.categories.length) issue("budget", [], "Budget categories are missing.", "Add itemized budget categories.");
  if (!schedule.items.length) issue("schedule", [], "The event schedule is empty.", "Include setup, main activities and cleanup.");
  if (schedule.items.length && !schedule.items.some(item => item.phase === "event")) issue("schedule", [], "The schedule contains no main event activities.", "Add at least one activity for the event itself.");
  if (!checklist.items.length) issue("checklist", [], "The preparation timeline is empty.", "Add preparation tasks and deadlines.");
  if (!checklist.vendors.length) issue("checklist", [], "Procurement requirements are missing.", "List any supplies, rentals or services to confirm.");
  const total = budget.categories.reduce((sum, category) => sum + category.total, 0);
  if (total !== requirements.budget) issue("budget", [], `Allocation is ${total} minor units against a budget of ${requirements.budget}.`, "Allocate the exact available budget, including any uncommitted reserve.");
  for (const category of budget.categories) {
    if (category.items.reduce((sum, item) => sum + item.cost, 0) !== category.total || category.total < 0 || category.items.some(item => item.cost < 0)) {
      issue("budget", [category.id], `${category.name} has inconsistent itemized costs.`, "Correct negative costs and make itemized costs sum to the allocation.");
    }
  }

  for (const [section, entries] of [
    ["budget", budget.categories.flatMap(category => [category, ...category.items])],
    ["schedule", schedule.items], ["checklist", [...checklist.items, ...checklist.vendors]],
  ] as const) {
    const seen = new Set<string>();
    for (const entry of entries) {
      if (seen.has(entry.id)) issue(section, [entry.id], "Duplicate identifier.", "Give every entry a unique, stable identifier.");
      seen.add(entry.id);
    }
  }

  const scheduleById = new Map(schedule.items.map(item => [item.id, item]));
  for (const [index, activity] of schedule.items.entries()) {
    if (activity.start >= activity.end || activity.start.slice(0, 10) !== requirements.date || activity.end.slice(0, 10) !== requirements.date) {
      issue("schedule", [activity.id], `${activity.title} has an invalid event time.`, "Set an end after the start, on the event date.");
    }
    if (!elapsedIds.has(activity.id) && activity.phase === "event" && (
      (requirements.start && activity.start.slice(11) < requirements.start) ||
      (requirements.end && activity.end.slice(11) > requirements.end)
    )) issue("schedule", [activity.id], `${activity.title} falls outside the event hours.`, "Move the main activity inside the requested hours.");
    if (!elapsedIds.has(activity.id) && activity.phase === "setup" && requirements.start && activity.end.slice(11) > requirements.start) {
      issue("schedule", [activity.id], `${activity.title} finishes after the event starts.`, "Finish setup before or at the requested start time.");
    }
    if (!elapsedIds.has(activity.id) && activity.phase === "cleanup" && requirements.end && activity.start.slice(11) < requirements.end) {
      issue("schedule", [activity.id], `${activity.title} starts before the event ends.`, "Begin cleanup at or after the requested end time.");
    }
    if (!elapsedIds.has(activity.id) && activity.capacity !== null && activity.capacity < requirements.guests) {
      issue("schedule", [activity.id], `${activity.title} lists capacity for ${activity.capacity} of ${requirements.guests} guests.`, "Provide sufficient capacity or an explicit rotation without conflicting attendance.");
    }
    for (const dependency of activity.dependencies) {
      const previous = scheduleById.get(dependency);
      if (previous && previous.end > activity.start) issue("schedule", [activity.id, previous.id], `${activity.title} begins before ${previous.title} finishes.`, "Move the dependent activity after its prerequisite.");
    }
    for (const other of schedule.items.slice(index + 1)) {
      if ((activity.exclusive || other.exclusive) && activity.resource.trim().toLowerCase() === other.resource.trim().toLowerCase() &&
          activity.start < other.end && other.start < activity.end) {
        issue("schedule", [activity.id, other.id], `${activity.title} overlaps with ${other.title} on ${activity.resource}.`, "Move one activity or assign a separate resource.");
      }
    }
  }

  const checklistById = new Map(checklist.items.map(item => [item.id, item]));
  for (const task of checklist.items) {
    const activity = task.activityId ? scheduleById.get(task.activityId) : undefined;
    if (task.completed) continue;
    if ((task.activityId && !activity) || task.deadline >= (activity?.start ?? `${requirements.date}T23:59`) || (today && task.deadline.slice(0, 10) < today)) {
      issue("checklist", [task.id], `${task.title} has an invalid deadline or linked activity.`, "Schedule the task before the related activity and no earlier than today.");
    }
    for (const dependency of task.dependencies) {
      const previous = checklistById.get(dependency);
      if (previous && !previous.completed && previous.deadline > task.deadline) issue("checklist", [task.id, previous.id], `${task.title} is due before its prerequisite.`, "Move its deadline after the prerequisite deadline.");
    }
  }
  for (const [section, entries] of [["schedule", schedule.items], ["checklist", checklist.items]] as const) {
    for (const id of dependencyErrors(entries)) issue(section, [id], "An entry has a missing or circular dependency.", "Reference an existing prerequisite and break any cycle.");
  }
  if (requirements.dietary && !checklist.dietaryActions.length) issue("checklist", [], "Dietary requirements have no actions.", "Add concrete steps to cover the dietary requirements.");
  if (requirements.accessibility && !checklist.accessibilityActions.length) issue("checklist", [], "Accessibility requirements have no actions.", "Add concrete steps to cover the accessibility requirements.");
  return issues;
}

