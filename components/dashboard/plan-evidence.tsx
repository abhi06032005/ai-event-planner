"use client";

import { useState } from "react";
import { CheckCircle2, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import type { Plan } from "@/lib/schemas/plan";

const sections = { budget: "Budget", schedule: "Schedule", checklist: "Checklist & vendors" };

export function PlanEvidence({ plan }: { plan: Plan }) {
  const [sourceFilter, setSourceFilter] = useState<"all" | "deterministic" | "auditor">("all");
  const tasks = new Map(plan.tasks.map(task => [task.id, task]));
  const deterministic = plan.validationIssues.map(issue => ({ ...issue, source: "Deterministic check" as const }));
  const auditor = plan.audit.issues.map(issue => ({ ...issue, source: "Devil’s Advocate" as const }));
  const findings =
    sourceFilter === "deterministic"
      ? deterministic
      : sourceFilter === "auditor"
        ? auditor
        : [...deterministic, ...auditor];

  const decision = {
    approved: "Both the independent audit and deterministic checks passed on this version.",
    "needs-review": "Review the unresolved findings before committing to the plan.",
    edited: "This version contains edits made after its last independent audit.",
  }[plan.status];

  return (
    <section className="card panel plan-evidence" aria-labelledby="planning-evidence">
      <div className="panel-heading">
        <div>
          <h2 id="planning-evidence">Why the plan looks this way</h2>
          <p>{decision}</p>
        </div>
        <span
          className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold"
          style={{
            borderColor: plan.status === "approved" ? "#4d6f35" : "#8a6a30",
            background: plan.status === "approved" ? "rgba(32, 46, 25, 0.85)" : "rgba(53, 40, 20, 0.85)",
            color: plan.status === "approved" ? "#dbff9e" : "#ffe1a6",
          }}
        >
          {plan.status === "approved" ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
          {plan.status === "approved" ? "Checks verified" : plan.status === "edited" ? "Post-audit edits" : "Review open"}
        </span>
      </div>

      {/* Audit & verification summary cards */}
      <div className="my-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="rounded-xl border border-[#342e47] bg-[#161321]/85 p-3">
          <div className="flex items-center justify-between text-xs font-semibold text-[#d3c6eb]">
            <span>Deterministic checks</span>
            <CheckCircle2 size={14} className={deterministic.length === 0 ? "text-[#c7fa58]" : "text-[#ffab9d]"} />
          </div>
          <strong className="mt-1 block text-sm text-[#f5f3ff]">
            {deterministic.length === 0 ? "All rules passed" : `${deterministic.length} flagged`}
          </strong>
        </div>

        <div className="rounded-xl border border-[#342e47] bg-[#161321]/85 p-3">
          <div className="flex items-center justify-between text-xs font-semibold text-[#d3c6eb]">
            <span>Devil’s Advocate</span>
            <ShieldCheck size={14} className={plan.audit.approved ? "text-[#c7fa58]" : "text-[#dfad72]"} />
          </div>
          <strong className="mt-1 block text-sm text-[#f5f3ff]">
            {plan.audit.approved ? "Signed off" : `${auditor.length || 1} finding(s)`}
          </strong>
        </div>

        <div className="rounded-xl border border-[#342e47] bg-[#161321]/85 p-3">
          <div className="flex items-center justify-between text-xs font-semibold text-[#d3c6eb]">
            <span>Correction rounds</span>
            <RotateCcw size={14} className="text-[#b596f2]" />
          </div>
          <strong className="mt-1 block text-sm text-[#f5f3ff]">
            {plan.revisions.length} of 2 rounds
          </strong>
        </div>
      </div>

      {plan.tasks.length > 0 && (
        <details className="line-details" open>
          <summary>Mastermind’s assignments</summary>
          <ul className="evidence-tasks">
            {plan.tasks.map(task => (
              <li key={task.id}>
                <h3>{sections[task.section]}</h3>
                <p>{task.description}</p>
                {task.dependencies.length > 0 && (
                  <p className="muted">
                    After{" "}
                    {task.dependencies
                      .map(id => {
                        const dependency = tasks.get(id);
                        return dependency ? sections[dependency.section] : id;
                      })
                      .join(", ")}
                  </p>
                )}
                {task.acceptanceCriteria.length > 0 && (
                  <>
                    <strong>Acceptance criteria</strong>
                    <ul className="bullets">
                      {task.acceptanceCriteria.map((item, index) => (
                        <li key={index}>{item}</li>
                      ))}
                    </ul>
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {plan.revisions.map(revision => (
        <details className="line-details" key={revision.round}>
          <summary>
            Correction round {revision.round} · {revision.sections.map(section => sections[section]).join(", ")}
          </summary>
          <dl className="evidence-issues">
            {revision.issues.map((issue, index) => (
              <div key={index}>
                <dt>{issue.explanation}</dt>
                <dd>{issue.correction}</dd>
              </div>
            ))}
          </dl>
          {revision.changes.length > 0 && (
            <>
              <h3>Recorded changes</h3>
              <ul className="bullets">
                {revision.changes.map((change, index) => (
                  <li key={index}>{change}</li>
                ))}
              </ul>
            </>
          )}
        </details>
      ))}
      {(deterministic.length > 0 || auditor.length > 0) && (
        <details className="line-details" open>
          <summary>Unresolved findings ({deterministic.length + auditor.length})</summary>
          <div className="my-2 flex flex-wrap gap-1.5" role="group" aria-label="Filter unresolved findings">
            {(
              [
                ["all", `All (${deterministic.length + auditor.length})`],
                ["deterministic", `Deterministic (${deterministic.length})`],
                ["auditor", `Devil’s Advocate (${auditor.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sourceFilter === key}
                onClick={() => setSourceFilter(key)}
                className="rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors"
                style={{
                  borderColor: sourceFilter === key ? "#c7fa58" : "#443a5c",
                  background: sourceFilter === key ? "rgba(199, 250, 88, 0.14)" : "#211c31",
                  color: sourceFilter === key ? "#e1ffa4" : "#cfc3e6",
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {findings.length === 0 ? (
            <p className="muted">No findings for this source filter.</p>
          ) : (
            <dl className="evidence-issues">
              {findings.map((issue, index) => (
                <div key={index}>
                  <dt>{issue.explanation}</dt>
                  <dd>
                    {issue.source} · {sections[issue.section]} · {issue.severity}
                  </dd>
                  <dd>{issue.correction}</dd>
                </div>
              ))}
            </dl>
          )}
        </details>
      )}
      {plan.audit.recommendations.length > 0 && (
        <details className="line-details">
          <summary>Auditor recommendations</summary>
          <ul className="bullets">
            {plan.audit.recommendations.map((recommendation, index) => (
              <li key={index}>{recommendation}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
