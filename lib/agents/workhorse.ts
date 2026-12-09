import { BudgetOutput, ChecklistOutput, ScheduleOutput } from "../schemas/plan";
import type { Issue, Requirements, Section, Sections, Task } from "../schemas/plan";
import { budgetSummary } from "../utils/format";
import type { Model } from "./gemini";
import type { ZodType } from "zod";

const guidance: Record<Section, string> = {
  budget: "Estimate costs in integer minor units (1/100 of requirements.currency, e.g., 50,000 INR = 5000000 minor units). Every item cost and category total must be non-negative integers; items must sum exactly to category.total and categories must sum exactly to requirements.budget. Set the contingency boolean for any reserve. Use realistic estimates. If costs are infeasible, explain exclusions in category or item names and use uncommitted reserve rather than false prices. Never claim quotes, bookings or availability.",
  schedule: "Create a day-of timeline on requirements.date with setup, event and cleanup phases. Use YYYY-MM-DDTHH:mm venue local time without seconds or timezone. When requirements.start or requirements.end is given, keep all phase='event' activities within those hours; schedule setup before start and cleanup after end on the same date. Use one consistent resource name per shared room or group, exclusive=true where contention is possible. Report capacity >= requirements.guests when known (or null for setup/cleanup). Give stable activity IDs with the activity- prefix and ensure dependent activities start after prerequisites end.",
  checklist: "Produce a pre-event preparation timeline with YYYY-MM-DDTHH:mm local deadlines >= today and strictly before (<) any linked activity's start time (or < 23:59 on requirements.date when activityId is null). Every checklist entry is a preparation task ahead of the activity—for example, confirm teardown crew/supplies ahead of event or cleanup start, never after it starts. Include procurement quantities and supplier questions in vendors, plus concrete dietaryActions and accessibilityActions whenever requirements request them. Use stable task- IDs and acyclic checklist dependencies with prerequisite deadlines <= dependent deadlines. Leave completed and locked false for new tasks.",
};
const schemas: {[K in Section]: ZodType<Sections[K]>} = {budget: BudgetOutput, schedule: ScheduleOutput, checklist: ChecklistOutput};
export function execute<K extends Section>(model: Model, section: K, input: {
  task: Task; requirements: Requirements; today: string; context: Partial<Sections>; issues: Issue[]; commitments?: unknown; assumptions: string[];
}) {
  return model(
    "You are Workhorse, the event planning execution specialist. Execute only the assigned section. Use the supplied section context for prerequisites. For corrections, revise using every actionable finding and retain stable IDs for existing entries. Preserve locked and completed entries. When commitments.asOf is present, retain elapsed schedule activities and schedule new or moved activities in the remaining event window. Address any disruption in commitments.request with concrete fallback options, responsible tasks, and feasible estimates; never claim a booking or contact was made. " + guidance[section],
    {...input, budgetDisplay: budgetSummary(input.requirements.budget, input.requirements.currency)},
    schemas[section],
  );
}

