import { AgentActivity, EventPlan, type Activity, type PartialSectionUpdate, type Plan, type Replan, type Requirements } from "../schemas/plan";

export async function requestPlan(
  payload: {requirements: Requirements; today: string} | Replan,
  onActivity: (activity: Activity) => void,
  signal: AbortSignal,
  onPartial?: (partial: PartialSectionUpdate) => void,
): Promise<Plan> {
  const response = await fetch("/api/plan", {method: "POST", signal,
    headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload)});
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.message === "string" ? error.message : "The planning service is unavailable.");
  }
  if (!response.body) throw new Error("The planning connection did not open.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let plan: Plan | undefined;
  try {
    while (true) {
      const {done, value} = await reader.read();
      buffer += decoder.decode(value, {stream: !done});
      if (done && buffer.trim()) buffer += "\n";
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "activity") onActivity(AgentActivity.parse(event.activity));
        if (event.type === "partial" && event.partial) onPartial?.(event.partial as PartialSectionUpdate);
        if (event.type === "result") plan = EventPlan.parse(event.plan);
        if (event.type === "error") throw new Error(event.message);
      }
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (!plan) throw new Error("The connection ended before the event plan was ready. Please try again.");
  return plan;
}

