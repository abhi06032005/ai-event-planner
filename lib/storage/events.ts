import { z } from "zod";
import { AgentActivity, EventPlan, Expense, type Plan } from "../schemas/plan";

export const legacyEventsKey = "eventpilot.events.v1";
export const eventId = z.string().min(1).max(80).regex(/^[\w-]+$/);
export const SavedEvent = z.object({ id: eventId, name: z.string().min(1).max(100),
  plan: EventPlan, expenses: z.array(Expense).max(250), versions: z.array(EventPlan).max(8),
  activity: z.array(AgentActivity).max(200).default([]) });
export type LocalEvent = z.infer<typeof SavedEvent>;

export function exportEvent(event: LocalEvent) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(event, null, 2)], {type: "application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${event.name.replace(/[^a-zA-Z0-9-]+/g, "-").replace(/^-|-$/g, "") || "eventpilot"}-plan.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function replacePlan(event: LocalEvent, plan: Plan): LocalEvent {
  return {...event, plan, versions: [event.plan, ...event.versions].slice(0, 8)};
}

