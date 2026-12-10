import { audit } from "../agents/auditor";
import { PlanningError, type Model } from "../agents/gemini";
import { delegate, redelegate } from "../agents/mastermind";
import { execute } from "../agents/workhorse";
import { EventPlan, validRequirements, type Activity, type Issue, type PartialSectionUpdate, type Plan, type Replan, type Requirements, type Section, type Sections, type Task } from "../schemas/plan";
import { dependencyErrors, validatePlan } from "../validation/plan";

type RunInput = {requirements: Requirements; today: string; replan?: Replan};
type Emit = (activity: Activity) => void;
const names: Record<Section, string> = {budget: "Budget", schedule: "Schedule", checklist: "Checklist and vendors"};

function requirementsForReplan(original: Requirements, interpreted: Requirements, replan: Replan) {
  const result = validRequirements(replan.today).safeParse({
    ...interpreted, ...replan.changes, type: original.type, currency: original.currency, name: original.name,
    budget: replan.changes.budget ?? original.budget,
  });
  if (!result.success) throw new PlanningError(result.error.issues[0].message);
  return result.data;
}

function keepCommitments<K extends Section>(section: K, updated: Sections[K], previous?: Plan, cutoff?: string): Sections[K] {
  if (section === "schedule") {
    const {items} = updated as Sections["schedule"];
    const locked = previous?.schedule.items.filter(item => item.locked || (cutoff !== undefined && item.end <= cutoff)) ?? [];
    const preserved = new Set(locked.map(item => item.id));
    return {items: [...locked, ...items.filter(item => !preserved.has(item.id)).map(item => ({...item, locked: false}))]} as Sections[K];
  }
  if (section === "checklist") {
    const checklist = updated as Sections["checklist"];
    const committed = previous?.checklist.items.filter(item => item.completed || item.locked) ?? [];
    const preserved = new Set(committed.map(item => item.id));
    return {...checklist, items: [...committed, ...checklist.items.filter(item => !preserved.has(item.id)).map(item => ({...item, completed: false, locked: false}))]} as Sections[K];
  }
  return updated;
}

function summarize(before: Sections, after: Sections, section: Section) {
  const old = section === "budget" ? before.budget.categories : before[section].items;
  const next = section === "budget" ? after.budget.categories : after[section].items;
  const keyed = new Map(old.map(item => [item.id, item]));
  const changed = next.filter(item => keyed.has(item.id) && JSON.stringify(keyed.get(item.id)) !== JSON.stringify(item));
  const added = next.filter(item => !keyed.has(item.id)).length;
  const removed = old.filter(item => !next.some(entry => entry.id === item.id)).length;
  const describe = (item: typeof old[number]) => {
    if ("total" in item) return `${item.name} (${item.total} minor units)`;
    if ("start" in item) return `${item.title} (${item.start.replace("T", " ")}–${item.end.slice(11)})`;
    return `${item.title} (due ${item.deadline.replace("T", " ")})`;
  };
  return [
    `${names[section]}: ${old.length} → ${next.length} entries (${added} added, ${removed} removed, ${changed.length} updated)`,
    ...changed.slice(0, 3).map(item => `${describe(keyed.get(item.id)!)} → ${describe(item)}`),
  ];
}

export async function runPlanner(
  model: Model,
  input: RunInput,
  emit: Emit,
  signal: AbortSignal,
  onPartial?: (partial: PartialSectionUpdate) => void,
): Promise<Plan> {
  const update = (agent: Activity["agent"], status: Activity["status"], kind: Activity["kind"], message: string, section?: Section) =>
    emit({agent, status, kind, message, section, at: new Date().toISOString()});
  const {today, replan} = input;
  const previous = replan?.previous;
  update("mastermind", "working", "started", replan ? "Identifying which sections your changes affect." : "Assessing requirements and delegating the planning work.");
  const revision = replan ? await redelegate(model, replan) : undefined;
  const brief = revision ?? await delegate(model, input.requirements, today);
  const requirements = revision && replan ? requirementsForReplan(input.requirements, revision.requirements, replan) : input.requirements;
  const tasks = brief.tasks;
  // A live replan must retain elapsed activities on the same event date.
  const cutoff = replan?.asOf && previous?.requirements.date === requirements.date &&
    replan.asOf.slice(0, 10) === today && requirements.date === today ? replan.asOf : undefined;
  const elapsedIds = new Set(previous?.schedule.items.filter(item => cutoff && item.end <= cutoff).map(item => item.id) ?? []);
  if ((new Set(tasks.map(task => task.id)).size !== tasks.length) ||
      (new Set(tasks.map(task => task.section)).size !== tasks.length) ||
      (!previous && tasks.length !== 3) || dependencyErrors(tasks).size) {
    throw new PlanningError("Mastermind returned invalid task dependencies. Please try again.");
  }
  const scheduleTask = tasks.find(task => task.section === "schedule");
  const checklistTask = tasks.find(task => task.section === "checklist");
  if (scheduleTask && checklistTask && !checklistTask.dependencies.includes(scheduleTask.id)) {
    checklistTask.dependencies.push(scheduleTask.id);
    if (dependencyErrors(tasks).size) throw new PlanningError("Mastermind returned circular planning assignments. Please try again.");
  }

  for (const task of tasks) update("mastermind", "working", "assigned", task.description, task.section);
  onPartial?.({section: "brief", data: {requirements, overview: brief.overview, assumptions: brief.assumptions, risks: brief.risks, tasks}});
  update("mastermind", "completed", "completed", tasks.length ? "Delegation complete." : "The existing sections can be retained for this change.");

  const state: Partial<Sections> = previous ? {budget: previous.budget, schedule: previous.schedule, checklist: previous.checklist} : {};
  const commitments = replan ? {expenses: replan.expenses, changes: replan.changes, request: replan.request, asOf: cutoff} : undefined;
  const revisions: Plan["revisions"] = [];
  const runTasks = async (selected: Task[], issues: Issue[], correcting: boolean) => {
    const pending = new Map(selected.map(task => [task.id, task]));
    while (pending.size) {
      signal.throwIfAborted();
      const ready = [...pending.values()].filter(task => task.dependencies.every(id => !pending.has(id)));
      const results = await Promise.all(ready.map(async task => {
        const section = task.section;
        update("workhorse", correcting ? "revising" : "working", "started", `${correcting ? "Revising" : "Building"} the ${names[section].toLowerCase()} section.`, section);
        const output = await execute(model, section, {
          task, requirements, today, context: state, assumptions: brief.assumptions,
          issues: issues.filter(issue => issue.section === section), commitments,
        });
        const delivered = keepCommitments(section, output, previous, cutoff);
        update("workhorse", correcting ? "revising" : "working", correcting ? "revised" : "completed", `${names[section]} section delivered.`, section);
        onPartial?.({section, data: delivered} as PartialSectionUpdate);
        return {section, output: delivered, id: task.id};
      }));
      for (const result of results) {
        Object.assign(state, {[result.section]: result.output});
        pending.delete(result.id);
      }
    }
    update("workhorse", "completed", "completed", correcting ? "Corrections are ready for another audit." : "The draft is ready for audit.");
  };

  await runTasks(tasks, [], false);
  let best: Plan | undefined;
  let bestScore = Infinity;
  for (let round = 0; round <= 2; round++) {
    signal.throwIfAborted();
    if (!state.budget || !state.schedule || !state.checklist) throw new PlanningError("A planning section is missing.");
    const candidate = {
      requirements, overview: brief.overview, assumptions: brief.assumptions, risks: brief.risks, tasks,
      budget: state.budget, schedule: state.schedule, checklist: state.checklist,
    };
    const validationIssues = validatePlan(candidate, today, elapsedIds);
    if (cutoff) {
      const previousItems = new Map(previous?.schedule.items.map(item => [item.id, item]) ?? []);
      for (const item of candidate.schedule.items) {
        if (elapsedIds.has(item.id) || item.start >= cutoff || validationIssues.length >= 100) continue;
        const old = previousItems.get(item.id);
        if (!old || old.start !== item.start) validationIssues.push({section: "schedule", affectedIds: [item.id], severity: "high",
          explanation: `The revised activity “${item.title}” starts before the live replanning time.`, correction: "Place new or moved activities in the remaining event window."});
      }
    }
    if (previous && previous.requirements.date !== requirements.date) {
      for (const task of previous.checklist.items.filter(item => item.locked || item.completed)) {
        if (!task.activityId) continue;
        const old = previous.schedule.items.find(item => item.id === task.activityId);
        const revised = candidate.schedule.items.find(item => item.id === task.activityId);
        if (old && (!revised || old.start !== revised.start) && validationIssues.length < 99) {
          validationIssues.push({section: "checklist", affectedIds: [task.id], severity: "high",
            explanation: `Confirm whether the retained commitment “${task.title}” transfers to the revised event date.`,
            correction: "Check the booking or commitment against the new dates before proceeding."});
        }
      }
    }
    if (replan && replan.expenses.reduce((sum, item) => sum + item.amount, 0) > requirements.budget) {
      validationIssues.unshift({section: "budget", affectedIds: [], severity: "high", explanation: "Recorded expenses already exceed the revised budget.", correction: "Increase the budget or review existing commitments."});
    }
    if (replan) {
      const spentByCategory = new Map<string, number>();
      for (const expense of replan.expenses) if (expense.categoryId) spentByCategory.set(expense.categoryId, (spentByCategory.get(expense.categoryId) ?? 0) + expense.amount);
      for (const [id, spent] of spentByCategory) {
        if (validationIssues.length >= 100) break;
        const category = candidate.budget.categories.find(item => item.id === id);
        if (!category || category.total < spent) validationIssues.push({section: "budget", affectedIds: [id], severity: "high",
          explanation: category ? `Recorded spending already exceeds the revised allocation for ${category.name}.` : "A budget category with recorded spending is missing from the revised plan.",
          correction: "Retain the original category ID and allocate at least the recorded spending, or flag the budget as infeasible."});
      }
    }
    update("auditor", "reviewing", "audit", round ? "Checking the revised plan independently." : "Checking feasibility, budget, timing and requirements.");
    let result: Plan["audit"];
    try {
      result = await audit(model, candidate, validationIssues, commitments);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof PlanningError)) throw error;
      const note = "Audit could not finish. " + error.message;
      update("auditor", "failed", "finalized", note);
      const fallback = best ?? EventPlan.parse({
        ...candidate, validationIssues: validationIssues.slice(0, 100),
        audit: {approved: false, issues: [], recommendations: []}, revisions,
        version: (previous?.version ?? 0) + 1, status: "needs-review", createdAt: new Date().toISOString(),
      });
      return {...fallback, revisions, audit: {...fallback.audit, approved: false,
        recommendations: [note, ...fallback.audit.recommendations.slice(0, 9)]}};
    }
    const approved = result.approved && result.issues.length === 0 && validationIssues.length === 0;
    const findings = [...validationIssues, ...result.issues];
    if (!approved && !findings.length) {
      for (const task of tasks) findings.push({section: task.section, severity: "medium", affectedIds: [], explanation: "The auditor did not approve this draft.", correction: "Review the section against the original acceptance criteria."});
    }
    const plan = EventPlan.parse({
      ...candidate, validationIssues: validationIssues.slice(0, 100), audit: {...result, approved},
      revisions, version: (previous?.version ?? 0) + 1,
      status: approved ? "approved" : "needs-review", createdAt: new Date().toISOString(),
    });
    onPartial?.({section: "audit", data: {audit: plan.audit, validationIssues: plan.validationIssues, status: plan.status}});
    if (approved) {
      update("auditor", "completed", "finalized", "The audit and deterministic checks passed.");
      return plan;
    }
    update("auditor", "rejected", "completed", "The draft needs changes before it can be approved.");
    for (const finding of findings) update("auditor", "rejected", "issue", finding.explanation, finding.section);
    const score = findings.reduce((sum, finding) => sum + (finding.severity === "high" ? 5 : finding.severity === "medium" ? 2 : 1), 0);
    if (score <= bestScore) { best = plan; bestScore = score; }

    const affected = tasks.filter(task => findings.some(finding => finding.section === task.section));
    // An audit may discover an affected section that Mastermind did not initially delegate.
    if (previous) {
      for (const section of ["budget", "schedule", "checklist"] as const) {
        if (!findings.some(finding => finding.section === section) || affected.some(task => task.section === section)) continue;
        let id = `repair-${section}`;
        while (tasks.some(task => task.id === id)) id += "-new";
        affected.push({id, section, description: `Resolve audit findings in ${section}.`, dependencies: [], priority: "high", constraints: [], acceptanceCriteria: ["Resolve actionable audit findings while preserving existing commitments."]});
      }
      const repairSchedule = affected.find(task => task.section === "schedule");
      const repairChecklist = affected.findIndex(task => task.section === "checklist");
      if (repairSchedule && repairChecklist >= 0) {
        const task = affected[repairChecklist];
        affected[repairChecklist] = {...task, dependencies: [...new Set([...task.dependencies, repairSchedule.id])]};
      }
    }
    if (round === 2 || !affected.length) break;
    for (const task of affected) update("workhorse", "revising", "revision", `${names[task.section]}: ${findings.filter(finding => finding.section === task.section).slice(0, 1).map(finding => finding.correction).join("").slice(0, 740)}`, task.section);
    try {
      await runTasks(affected, findings, true);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof PlanningError)) throw error;
      const note = "A requested correction could not finish. " + error.message;
      update("workhorse", "failed", "workflow", note);
      update("auditor", "rejected", "finalized", "The last reviewed draft is ready for your review.");
      const fallback = best ?? plan;
      return {...fallback, revisions, audit: {...fallback.audit,
        recommendations: [note, ...fallback.audit.recommendations.slice(0, 9)]}};
    }
    revisions.push({round: round + 1, sections: affected.map(task => task.section), issues: findings.slice(0, 100),
      changes: affected.flatMap(task => summarize(candidate, state as Sections, task.section))});
  }
  update("auditor", "rejected", "finalized", "The best available plan is ready for your review. Some findings remain unresolved.");
  if (!best) throw new PlanningError("No draft was available for review.");
  return {...best, revisions};
}

