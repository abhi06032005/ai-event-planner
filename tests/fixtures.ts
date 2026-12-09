import type { Plan, Requirements, Task } from "../lib/schemas/plan";

export const today = "2029-04-01";
export const birthday: Requirements = {
  type: "Birthday", name: "Garden Birthday", date: "2029-05-20", budget: 5_000_000, guests: 100, currency: "INR",
  details: "Catering, cake and entertainment", location: "Pune", start: "", end: "", setting: "outdoor",
  priorities: "", dietary: "", accessibility: "", instructions: "",
};

export function delegation() {
  const tasks: Task[] = [
    {id: "budget-task", section: "budget", description: "Estimate event costs", dependencies: [], priority: "high", constraints: [], acceptanceCriteria: ["Balance allocation"]},
    {id: "schedule-task", section: "schedule", description: "Arrange activities", dependencies: [], priority: "high", constraints: [], acceptanceCriteria: ["Avoid conflicts"]},
    {id: "checklist-task", section: "checklist", description: "List preparations", dependencies: ["schedule-task"], priority: "medium", constraints: [], acceptanceCriteria: ["Link prerequisites"]},
  ];
  return {overview: "A celebration with dinner and entertainment.", assumptions: ["Venue details to confirm."], risks: [], tasks};
}

export function fixture(requirements: Requirements = birthday): Plan {
  return {
    ...delegation(), requirements, status: "approved", audit: {approved: true, issues: [], recommendations: []}, validationIssues: [], revisions: [],
    version: 1, createdAt: "2029-04-01T00:00:00.000Z",
    budget: {categories: [{id: "food", name: "Food", total: requirements.budget, contingency: false, items: [{id: "food-catering", name: "Catering", cost: requirements.budget}]}]},
    schedule: {items: [
      {id: "activity-setup", title: "Room setup", start: requirements.date + "T10:00", end: requirements.date + "T11:00", phase: "setup", resource: "Ballroom", exclusive: true, capacity: null, dependencies: [], locked: false, notes: ""},
      {id: "activity-dinner", title: "Dinner", start: requirements.date + "T11:00", end: requirements.date + "T12:00", phase: "event", resource: "Ballroom", exclusive: true, capacity: requirements.guests, dependencies: ["activity-setup"], locked: false, notes: ""},
    ]},
    checklist: {items: [{id: "task-menu", title: "Confirm menu", category: "Food", deadline: requirements.date + "T09:00", priority: "high", dependencies: [], activityId: "activity-dinner", completed: false, locked: false}],
      vendors: [{id: "vendor-catering", name: "Catering", quantity: requirements.guests + " servings", requirements: "Provide a menu and service staff.", questions: ["Is delivery included?"]}],
      dietaryActions: [], accessibilityActions: []},
  };
}

