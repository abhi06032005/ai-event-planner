import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PlanningError, providerMessage, type Model } from "../lib/agents/gemini";
import { runPlanner } from "../lib/orchestration/planner";
import { AuditResult, BudgetOutput, ChecklistOutput, EventPlan, MastermindOutput, ScheduleOutput, validRequirements, type Activity, type Plan, type Replan, type Section } from "../lib/schemas/plan";
import { validatePlan } from "../lib/validation/plan";
import { evaluatePerGuestSpend, isValidCalendarDate } from "../lib/validation/plan";
import { budgetSummary, toMinor } from "../lib/utils/format";
import { birthday, delegation, fixture, today } from "./fixtures";

function fake(plan: Plan, {invalidRounds = 0, reject = false, replanSections}: {invalidRounds?: number; reject?: boolean; replanSections?: Section[]} = {}) {
  const calls = {mastermind: 0, budget: 0, schedule: 0, checklist: 0, auditor: 0};
  const model: Model = async (system, input, schema) => {
    let output: unknown;
    const responseSchema: z.ZodType = schema;
    if (responseSchema === MastermindOutput || system.includes("Interpret the requested change")) {
      calls.mastermind++;
      const brief = delegation();
      output = replanSections ? {...brief, requirements: plan.requirements, tasks: brief.tasks.filter(task => replanSections.includes(task.section))} : brief;
    } else if (responseSchema === BudgetOutput) {
      output = structuredClone(plan.budget);
      if (++calls.budget <= invalidRounds) (output as Plan["budget"]).categories[0].total--;
    } else if (responseSchema === ScheduleOutput) {
      output = structuredClone(plan.schedule);
      if (++calls.schedule <= invalidRounds) (output as Plan["schedule"]).items[1].start = plan.requirements.date + "T10:30";
    } else if (responseSchema === ChecklistOutput) {
      calls.checklist++;
      expect((input as {context: {schedule?: Plan["schedule"]}}).context.schedule?.items[1].id).toBe("activity-dinner");
      output = plan.checklist;
    } else if (responseSchema === AuditResult) {
      calls.auditor++;
      const findings = (input as {deterministicFindings: unknown[]}).deterministicFindings;
      output = reject ? {approved: false, issues: [{section: "budget", severity: "high", affectedIds: [],
        explanation: "The budget cannot cover catering.", correction: "Increase budget or scope a bring-your-own event."}], recommendations: []}
        : {approved: !findings.length, issues: [], recommendations: []};
    }
    return schema.parse(output);
  };
  return {model, calls};
}
const signal = () => new AbortController().signal;

describe("Event requirements and validation", () => {
  it("validates money precisely and rejects dates, counts and budgets outside the supported range", () => {
    expect(toMinor("800000.42")).toBe(80_000_042);
    expect(toMinor("1.002")).toBeNaN();
    for (const patch of [{date: "2029-02-30"}, {date: "2028-12-31"}, {budget: -1}, {guests: 0.1}]) {
      expect(validRequirements(today).safeParse({...birthday, ...patch}).success).toBe(false);
    }
    expect(EventPlan.parse(fixture()).requirements).toEqual(birthday);
  });

  it("finds insufficient capacity, missing accommodations and circular dependencies", () => {
    const plan = fixture();
    plan.requirements = {...plan.requirements, guests: 200, dietary: "Vegan", accessibility: "Step-free access"};
    plan.schedule.items[0].dependencies.push("activity-dinner");
    expect(validatePlan(plan).map(issue => issue.explanation)).toEqual(expect.arrayContaining([
      expect.stringContaining("capacity for 100 of 200 guests"), expect.stringContaining("circular dependency"),
      "Dietary requirements have no actions.", "Accessibility requirements have no actions.",
    ]));
  });

  it("flags shared resource overlap when either activity reserves it exclusively", () => {
    const plan = fixture();
    const [setup, dinner] = plan.schedule.items;
    dinner.start = plan.requirements.date + "T10:30";
    dinner.dependencies = [];
    dinner.exclusive = false;
    expect(validatePlan(plan)).toContainEqual(expect.objectContaining({
      section: "schedule", affectedIds: [setup.id, dinner.id], explanation: expect.stringContaining("overlaps"),
    }));
    setup.exclusive = false;
    expect(validatePlan(plan)).not.toContainEqual(expect.objectContaining({explanation: expect.stringContaining("overlaps")}));
  });

  it("allows setup before and cleanup after event hours while bounding main event activities and pre-event deadlines", () => {
    const plan = fixture({...birthday, start: "11:00", end: "12:00"});
    plan.schedule.items.push({
      id: "activity-cleanup", title: "Teardown", start: birthday.date + "T12:00", end: birthday.date + "T13:00",
      phase: "cleanup", resource: "Ballroom", exclusive: true, capacity: null, dependencies: ["activity-dinner"], locked: false, notes: "",
    });
    expect(validatePlan(plan)).toEqual([]);

    const invalidTask = structuredClone(plan);
    invalidTask.checklist.items[0].activityId = "activity-cleanup";
    invalidTask.checklist.items[0].deadline = birthday.date + "T12:00";
    expect(validatePlan(invalidTask)).toContainEqual(expect.objectContaining({
      section: "checklist", explanation: expect.stringContaining("invalid deadline"),
    }));
  });

  it("formats human-readable minor-unit budget context for agents", () => {
    expect(budgetSummary(5_000_000, "INR")).toBe("50,000 INR (5000000 minor units)");
    expect(budgetSummary(12_345, "USD")).toBe("123.45 USD (12345 minor units)");
  });

  it("validates calendar dates, per-guest spend feasibility bounds, and event time ordering", () => {
    expect(isValidCalendarDate("2029-05-20")).toBe(true);
    expect(isValidCalendarDate("2029-02-30")).toBe(false);
    expect(evaluatePerGuestSpend(5_000_000, 100, "INR").status).toBe("passed");
    expect(evaluatePerGuestSpend(500_000, 500, "INR").status).toBe("warning");
    expect(evaluatePerGuestSpend(50_000_000, 100, "USD").status).toBe("passed");
    expect(evaluatePerGuestSpend(100_000_000, 100, "USD").status).toBe("warning");

    const invalidHours = fixture({...birthday, start: "16:00", end: "15:00"});
    expect(validatePlan(invalidHours)).toContainEqual(expect.objectContaining({
      section: "schedule",
      explanation: expect.stringContaining("end time must be after start time"),
    }));
  });
});

describe("Multi-agent orchestration", () => {
  it.each([
    birthday,
    {...birthday, type: "Wedding" as const, guests: 300, budget: 80_000_000, details: "Multiple ceremonies and photography"},
    {...birthday, type: "Hackathon" as const, guests: 200, budget: 15_000_000, details: "Internet, mentors, judging, registration and prizes"},
  ])("plans a $type using separate model calls and an independent audit", async requirements => {
    const {model, calls} = fake(fixture(requirements));
    const plan = await runPlanner(model, {requirements, today}, () => undefined, signal());
    expect(plan.status).toBe("approved");
    expect(calls).toEqual({mastermind: 1, budget: 1, schedule: 1, checklist: 1, auditor: 1});
  });

  it("detects wrong allocations and overlaps, then corrects only affected sections", async () => {
    const {model, calls} = fake(fixture(), {invalidRounds: 1});
    const log: Activity[] = [];
    const plan = await runPlanner(model, {requirements: birthday, today}, item => log.push(item), signal());
    expect(plan.status).toBe("approved");
    expect(plan.revisions[0].sections).toEqual(["budget", "schedule"]);
    expect(plan.revisions[0].issues.map(issue => issue.explanation)).toEqual(expect.arrayContaining([expect.stringContaining("Allocation"), expect.stringContaining("overlaps")]));
    expect(calls).toEqual({mastermind: 1, budget: 2, schedule: 2, checklist: 1, auditor: 2});
    expect(log.map(item => item.kind)).toEqual(expect.arrayContaining(["assigned", "issue", "revision", "revised", "finalized"]));
  });

  it("caps corrections and returns rejection for an infeasible budget", async () => {
    const requirements = {...birthday, guests: 500, budget: 100_000};
    const {model, calls} = fake(fixture(requirements), {reject: true});
    const plan = await runPlanner(model, {requirements, today}, () => undefined, signal());
    expect(plan.status).toBe("needs-review");
    expect(plan.audit.approved).toBe(false);
    expect(plan.audit.issues[0].explanation).toContain("cannot cover catering");
    expect(calls.budget).toBe(3);
    expect(calls.auditor).toBe(3);
  });

  it("returns the reviewed draft if a correction is interrupted by the provider", async () => {
    const {model, calls} = fake(fixture(), {invalidRounds: 1});
    const unreliable: Model = (system, input, schema) => {
      if ((schema as z.ZodType) === BudgetOutput && calls.budget) return Promise.reject(new PlanningError("Provider unavailable."));
      return model(system, input, schema);
    };
    const plan = await runPlanner(unreliable, {requirements: birthday, today}, () => undefined, signal());
    expect(plan.status).toBe("needs-review");
    expect(plan.validationIssues.length).toBeGreaterThan(0);
    expect(plan.audit.recommendations[0]).toContain("correction could not finish");
  });

  it("returns an unaudited draft as needing review if the first audit cannot finish", async () => {
    const {model} = fake(fixture());
    const unreliable: Model = (system, input, schema) => {
      if ((schema as z.ZodType) === AuditResult) return Promise.reject(new PlanningError("Provider unavailable."));
      return model(system, input, schema);
    };
    const plan = await runPlanner(unreliable, {requirements: birthday, today}, () => undefined, signal());
    expect(plan.status).toBe("needs-review");
    expect(plan.audit.approved).toBe(false);
    expect(plan.audit.recommendations[0]).toContain("Audit could not finish");
  });

  it("replans for 150 guests with the original budget and completed tasks", async () => {
    const previous = fixture();
    previous.checklist.items[0].completed = true;
    const requirements = {...birthday, guests: 150};
    const request: Replan = {previous, changes: {guests: 150}, expenses: [], request: "", today};
    const modelOutput = fixture(requirements);
    modelOutput.requirements.budget = birthday.budget * 2.5;
    const {model, calls} = fake(modelOutput, {replanSections: ["budget", "schedule"]});
    const plan = await runPlanner(model, {requirements: birthday, today, replan: request}, () => undefined, signal());
    expect(plan.requirements.budget).toBe(birthday.budget);
    expect(plan.schedule.items[1].capacity).toBe(150);
    expect(plan.checklist).toEqual(previous.checklist);
    expect(plan.version).toBe(2);
    expect(calls.checklist).toBe(0);
  });

  it("preserves elapsed activities during same-day replanning", async () => {
    const previous = fixture();
    const revised = fixture();
    revised.schedule.items[0].start = birthday.date + "T08:00";
    revised.schedule.items[0].end = birthday.date + "T09:00";
    const request: Replan = {previous, changes: {}, expenses: [], request: "A vendor is delayed", today: birthday.date, asOf: birthday.date + "T11:00"};
    const {model} = fake(revised, {replanSections: ["schedule"]});
    const plan = await runPlanner(model, {requirements: birthday, today: birthday.date, replan: request}, () => undefined, signal());
    expect(plan.schedule.items.find(item => item.id === "activity-setup")).toEqual(previous.schedule.items[0]);
  });

  it("audits spending against individual retained budget categories", async () => {
    const previous = fixture();
    const revised = fixture();
    revised.budget.categories = [{id: "replacement", name: "New supplies", total: birthday.budget, contingency: false, items: [{id: "new-cost", name: "Supplies", cost: birthday.budget}]}];
    const request: Replan = {previous, changes: {}, expenses: [{id: "deposit", name: "Catering deposit", date: today, amount: 100, categoryId: "food"}], request: "Vendor cancellation", today};
    const {model, calls} = fake(revised, {replanSections: ["budget"]});
    const plan = await runPlanner(model, {requirements: birthday, today, replan: request}, () => undefined, signal());
    expect(plan.status).toBe("needs-review");
    expect(plan.validationIssues).toContainEqual(expect.objectContaining({section: "budget", explanation: expect.stringContaining("recorded spending is missing")}));
    expect(calls.budget).toBe(3);
  });

  it("reduces a budget by 20% while retaining the schedule, checklist and recorded spending", async () => {
    const previous = fixture();
    previous.schedule.items[0].locked = true;
    previous.checklist.items[0].completed = true;
    const budget = 4_000_000;
    const expenses = [{id: "deposit", name: "Caterer deposit", date: today, amount: 100_000, categoryId: "food"}];
    const request: Replan = {previous, changes: {budget}, expenses, request: "Reduce the total budget by 20 percent.", today};
    const {model, calls} = fake(fixture({...birthday, budget}), {replanSections: ["budget"]});
    const withExpenses: Model = (system, input, schema) => {
      if ((schema as z.ZodType) === BudgetOutput || (schema as z.ZodType) === AuditResult) {
        expect(input).toMatchObject({commitments: {expenses}, budgetDisplay: expect.stringContaining("INR")});
      }
      return model(system, input, schema);
    };
    const plan = await runPlanner(withExpenses, {requirements: birthday, today, replan: request}, () => undefined, signal());
    expect(plan.status).toBe("approved");
    expect(plan.requirements.budget).toBe(budget);
    expect(plan.budget.categories.reduce((sum, category) => sum + category.total, 0)).toBe(budget);
    expect(plan.schedule).toEqual(previous.schedule);
    expect(plan.checklist).toEqual(previous.checklist);
    expect(calls).toEqual({mastermind: 1, budget: 1, schedule: 0, checklist: 0, auditor: 1});
  });
});

describe("API errors", () => {
  it.each([
    [new Error("API_KEY_INVALID"), "API key"], [{status: 429}, "rate limited"],
    [new Error("timed out"), "too long"], [new SyntaxError("malformed JSON"), "invalid plan response"],
    [z.string().safeParse(12).error, "invalid plan response"],
  ])("classifies provider error %s", (error, message) => {
    expect(providerMessage(error)).toContain(message);
  });
});

