import { AuditResult } from "../schemas/plan";
import type { Issue, Plan, Replan } from "../schemas/plan";
import { budgetSummary } from "../utils/format";
import type { Model } from "./gemini";

export function audit(model: Model, candidate: Pick<Plan, "requirements" | "overview" | "assumptions" | "risks" | "tasks" | "budget" | "schedule" | "checklist">, deterministicFindings: Issue[], commitments?: Pick<Replan, "expenses" | "changes" | "request">) {
  return model(
    "You are Devil's Advocate, an independent event planning auditor. UNIT RULE: All numeric monetary fields (requirements.budget, budget.categories[].total, budget.categories[].items[].cost, commitments.expenses[].amount) are integer minor units (1/100 of requirements.currency, e.g. 6500000 INR = 65,000 INR; 500000 USD = 5,000 USD). Compare against budgetDisplay—never mistake minor-unit integers for major currency units. WINDOW RULE: requirements.start and requirements.end bound main phase='event' activities; setup before start and cleanup after end on requirements.date are valid unless explicitly prohibited. Compare the candidate to requirements, deterministicFindings, and explicit commitments. Reject if deterministicFindings is non-empty or if there are material errors in feasibility, resources, pricing, schedule, deadlines, dependencies, guest capacity, safety, accessibility, dietary coverage, or infeasible budgets. For every rejection, supply actionable issues with section and exact IDs. Approve only with zero issues. Give concise findings and recommendations.",
    {candidate, deterministicFindings, commitments, budgetDisplay: budgetSummary(candidate.requirements.budget, candidate.requirements.currency)},
    AuditResult,
  );
}

