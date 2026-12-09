import type { Plan } from "@/lib/schemas/plan";

const sections = {budget: "Budget", schedule: "Schedule", checklist: "Checklist & vendors"};

export function PlanEvidence({plan}: {plan: Plan}) {
  const tasks = new Map(plan.tasks.map(task => [task.id, task]));
  const findings = [...plan.validationIssues.map(issue => ({...issue, source: "Deterministic check"})),
    ...plan.audit.issues.map(issue => ({...issue, source: "Devil’s Advocate"}))];
  const decision = {
    approved: "Both the independent audit and deterministic checks passed on this version.",
    "needs-review": "Review the unresolved findings before committing to the plan.",
    edited: "This version contains edits made after its last independent audit.",
  }[plan.status];
  return <section className="card panel plan-evidence" aria-labelledby="planning-evidence">
    <h2 id="planning-evidence">Why the plan looks this way</h2>
    <p>{decision}</p>
    {plan.tasks.length > 0 && <details className="line-details" open>
      <summary>Mastermind’s assignments</summary>
      <ul className="evidence-tasks">{plan.tasks.map(task => <li key={task.id}>
        <h3>{sections[task.section]}</h3>
        <p>{task.description}</p>
        {task.dependencies.length > 0 && <p className="muted">After {task.dependencies.map(id => {
          const dependency = tasks.get(id);
          return dependency ? sections[dependency.section] : id;
        }).join(", ")}</p>}
        {task.acceptanceCriteria.length > 0 && <><strong>Acceptance criteria</strong><ul className="bullets">{task.acceptanceCriteria.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
      </li>)}</ul>
    </details>}
    {plan.revisions.map(revision => <details className="line-details" key={revision.round}>
      <summary>Correction round {revision.round} · {revision.sections.map(section => sections[section]).join(", ")}</summary>
      <dl className="evidence-issues">{revision.issues.map((issue, index) => <div key={index}><dt>{issue.explanation}</dt><dd>{issue.correction}</dd></div>)}</dl>
      {revision.changes.length > 0 && <><h3>Recorded changes</h3><ul className="bullets">{revision.changes.map((change, index) => <li key={index}>{change}</li>)}</ul></>}
    </details>)}
    {findings.length > 0 && <details className="line-details" open>
      <summary>Unresolved findings ({findings.length})</summary>
      <dl className="evidence-issues">{findings.map((issue, index) => <div key={index}>
        <dt>{issue.explanation}</dt><dd>{issue.source} · {sections[issue.section]}</dd><dd>{issue.correction}</dd>
      </div>)}</dl>
    </details>}
    {plan.audit.recommendations.length > 0 && <details className="line-details">
      <summary>Auditor recommendations</summary>
      <ul className="bullets">{plan.audit.recommendations.map((recommendation, index) => <li key={index}>{recommendation}</li>)}</ul>
    </details>}
  </section>;
}

