import { EventRequirements, MastermindOutput } from "../schemas/plan";
import type { Replan, Requirements } from "../schemas/plan";
import { budgetSummary } from "../utils/format";
import type { Model } from "./gemini";

const role = "You are Mastermind, a senior event planning manager. All monetary amounts in requirements (budget), changes.budget, and expenses are integer minor units (1/100 of currency, e.g., 5000000 INR = 50,000 INR; 100000 USD = 1,000 USD). Use budgetDisplay for the human-readable currency amount in overview, assumptions, and constraints, while always returning integer minor units in requirements.budget. Assess feasibility and state realistic assumptions, particularly when core costs may exceed the budget. An unallocated reserve or costs marked unconfirmed are better than fabricated quotes. Delegate planning via tasks with unique IDs, dependencies, real acceptance criteria, and constraints (remembering setup may precede event start and cleanup may follow event end, while checklist tasks are pre-event preparations). Workhorse produces the actual plan.";

export function delegate(model: Model, requirements: Requirements, today: string) {
  return model(
    role + " Delegate exactly one task per section (budget, schedule, checklist). Checklist must depend on schedule so it can link event activities. Do not make a plan.",
    {requirements, today, budgetDisplay: budgetSummary(requirements.budget, requirements.currency)},
    MastermindOutput,
  );
}

export function redelegate(model: Model, replan: Replan) {
  const targetBudget = replan.changes.budget ?? replan.previous.requirements.budget;
  const currency = replan.previous.requirements.currency;
  return model(
    role + " Interpret the requested change into a full requirements object. Preserve fields unless the request changes them. Keep the original type, currency and event name. The explicit changes object takes precedence over natural language. Use the existing budget unless changes.budget is present. Fit the revision within that ceiling and identify scope reductions or unresolved costs if needed. Delegate only affected sections, at most one task per section. If checklist and schedule are both delegated, make checklist depend on schedule. Preserve all completed tasks, locked commitments, collected expenses and their implications. Describe conflicts in risks. For disruptions (vendor cancellation, weather, venue loss, transport delays, missing supplies or changes during the event), prioritize safety and urgent coordination, explicitly address the incident, assign relevant replacement resources/tasks, and preserve elapsed activities when asOf is supplied. Do not silently drop a disruption or assume suppliers or emergency services have been contacted. Do not invent a confirmed replacement.",
    {
      ...replan,
      budgetDisplay: budgetSummary(replan.previous.requirements.budget, currency),
      ...(replan.changes.budget !== undefined ? {requestedBudgetDisplay: budgetSummary(targetBudget, currency)} : {}),
    },
    MastermindOutput.extend({requirements: EventRequirements}),
  );
}

