import type { Activity } from "@/lib/schemas/plan";

export type AgentId = Activity["agent"];

export const personas = {
  mastermind: {
    name: "Mastermind", role: "Strategy & delegation", image: "/agents/mastermind.webp",
    introduction: "Hey, I’m Mastermind! Eight arms, one mission: get your event off the ground. What are we planning?",
    voice: {pitch: 1.15, rate: 1},
  },
  workhorse: {
    name: "Workhorse", role: "Budget, schedule & tasks", image: "/agents/workhorse.webp",
    introduction: "Workhorse here! I turn the big idea into a budget, a schedule, and a checklist. Give me the numbers and I’ll get my toolbox.",
    voice: {pitch: 0.88, rate: 1.03},
  },
  auditor: {
    name: "Devil’s Advocate", role: "Quality & feasibility audit", image: "/agents/devils-advocate.webp",
    introduction: "Devil’s Advocate here. I bring a magnifying glass to the party. I’ll look for clashes, missing details, and sneaky costs.",
    voice: {pitch: 1.07, rate: 0.95},
  },
} as const satisfies Record<AgentId, {name: string; role: string; image: string; introduction: string; voice: {pitch: number; rate: number}}>;

export const agentIds: AgentId[] = ["mastermind", "workhorse", "auditor"];

export function agentGreeting(activity: Activity) {
  if (activity.agent === "mastermind" && activity.kind === "started") {
    return "Hey, Mastermind here! Let’s get the crew a brief.";
  }
  if (activity.agent === "workhorse" && activity.kind === "started") {
    return activity.status === "revising" ? "Back to the toolbox. I’m on the fix." : "Workhorse reporting in. Hard hat on!";
  }
  if (activity.agent === "auditor" && activity.kind === "audit") {
    return "Devil’s Advocate here. Magnifier out!";
  }
  if (activity.kind === "finalized" && activity.status === "completed") {
    return "I’ve checked the details. This plan gets my stamp!";
  }
  if (activity.kind === "finalized" && activity.status === "rejected") {
    return "A few things still need a closer look. I’ve left notes for you.";
  }
  return "";
}

