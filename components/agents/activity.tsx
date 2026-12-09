"use client";

import { useEffect, useState } from "react";
import {
  Activity as Pulse,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  LockKeyhole,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import type { Activity, Plan, RecordedExpense, Section } from "@/lib/schemas/plan";
import { money } from "@/lib/utils/format";
import { Mascot } from "./mascot";
import { agentGreeting, agentIds, personas } from "./personas";

export type DashboardTab = "Overview" | "Budget" | "Schedule" | "Checklist" | "Risks & audit" | "Vendors" | "What If?";

export type AgentCheckId =
  | "budget-balance"
  | "room-exclusivity"
  | "pre-event-deadlines"
  | "locked-protection"
  | "audit-status";

export type AgentCheckStatus = "passed" | "warning" | "failed" | "neutral";

export type AgentCheckItem = {
  id: AgentCheckId | string;
  label: string;
  badge: string;
  status: AgentCheckStatus;
  source: string;
  summary: string;
  details: string[];
  issues?: Array<{ source: string; severity: string; explanation: string; correction: string }>;
  tab?: DashboardTab;
  highlightId?: string;
};

const norm = (value: string) => value.trim().toLowerCase();

function checkStatusStyle(status: AgentCheckStatus) {
  switch (status) {
    case "passed":
      return {
        border: "1px solid #4d6f35",
        background: "rgba(32, 46, 25, 0.85)",
        color: "#dbff9e",
        dot: "#c7fa58",
        badgeBg: "rgba(199, 250, 88, 0.14)",
      };
    case "warning":
      return {
        border: "1px solid #8a6a30",
        background: "rgba(53, 40, 20, 0.86)",
        color: "#ffe1a6",
        dot: "#dfad72",
        badgeBg: "rgba(223, 173, 114, 0.16)",
      };
    case "failed":
      return {
        border: "1px solid #8d434c",
        background: "rgba(58, 27, 34, 0.88)",
        color: "#ffb9b0",
        dot: "#ffab9d",
        badgeBg: "rgba(255, 171, 157, 0.16)",
      };
    default:
      return {
        border: "1px solid #4c3e64",
        background: "rgba(33, 28, 47, 0.85)",
        color: "#ded4f2",
        dot: "#b596f2",
        badgeBg: "rgba(181, 150, 242, 0.14)",
      };
  }
}

function CheckStatusIcon({ id, status }: { id: string; status: AgentCheckStatus }) {
  if (id === "locked-protection") return <LockKeyhole size={14} />;
  if (id === "audit-status" && status === "passed") return <ShieldCheck size={14} />;
  if (status === "passed") return <CheckCircle2 size={14} />;
  if (status === "warning") return <AlertTriangle size={14} />;
  if (status === "failed") return <ShieldAlert size={14} />;
  return <ShieldCheck size={14} />;
}

function collectSectionIssues(plan: Plan, section: Section) {
  return [
    ...plan.validationIssues.filter(i => i.section === section).map(i => ({ ...i, source: "Deterministic validator" })),
    ...plan.audit.issues.filter(i => i.section === section).map(i => ({ ...i, source: "Devil’s Advocate" })),
  ];
}

export function evaluatePlanChecks(
  plan: Plan,
  expenses: RecordedExpense[] = [],
  activity: Activity[] = [],
): AgentCheckItem[] {
  const { requirements, budget, schedule, checklist } = plan;
  const currency = requirements.currency;

  // 1. Budget Balance
  const allocated = budget.categories.reduce((sum, cat) => sum + cat.total, 0);
  const ceiling = requirements.budget;
  const variance = allocated - ceiling;
  const itemizedMismatches = budget.categories.filter(
    cat => cat.items.reduce((sum, item) => sum + item.cost, 0) !== cat.total || cat.total < 0 || cat.items.some(item => item.cost < 0),
  );
  const actualTotal = expenses.reduce((sum, item) => sum + item.amount, 0);
  const overAllocatedCats = budget.categories.filter(
    cat => expenses.filter(item => item.categoryId === cat.id).reduce((sum, item) => sum + item.amount, 0) > cat.total,
  );
  const budgetIssues = collectSectionIssues(plan, "budget");
  const budgetStatus: AgentCheckStatus =
    variance !== 0 || itemizedMismatches.length > 0 || actualTotal > ceiling || budgetIssues.some(i => i.severity === "high")
      ? "failed"
      : budgetIssues.length > 0 || overAllocatedCats.length > 0
        ? "warning"
        : "passed";

  const budgetDetails: string[] = [
    `Allocation vs ceiling: ${money(allocated, currency)} planned across ${budget.categories.length} categories against ${money(ceiling, currency)} budget${variance === 0 ? " (exact balance)" : ` (${variance > 0 ? "+" : ""}${money(variance, currency)})`}.`,
    itemizedMismatches.length === 0
      ? `Itemized line items match every category total.`
      : `Itemized mismatch in: ${itemizedMismatches.map(c => c.name).join(", ")}.`,
  ];
  if (expenses.length > 0) {
    budgetDetails.push(
      `Recorded expenses: ${money(actualTotal, currency)} (${Math.round((actualTotal / Math.max(1, ceiling)) * 100)}% used${overAllocatedCats.length ? `; over allocation in ${overAllocatedCats.map(c => c.name).join(", ")}` : ""}).`,
    );
  }

  const budgetCheck: AgentCheckItem = {
    id: "budget-balance",
    label: "Budget Balance",
    badge:
      variance !== 0
        ? "Variance"
        : actualTotal > ceiling
          ? "Over ceiling"
          : overAllocatedCats.length > 0
            ? "Over category"
            : budgetIssues.length > 0
              ? "Review"
              : "Balanced",
    status: budgetStatus,
    source: "Deterministic + Devil’s Advocate",
    summary:
      budgetStatus === "passed"
        ? `Exact ${money(ceiling, currency)} budget allocation verified across ${budget.categories.length} categories.`
        : `Budget requires attention (${budgetIssues.length || 1} check flag).`,
    details: budgetDetails,
    issues: budgetIssues,
    tab: "Budget",
    highlightId: itemizedMismatches[0] ? `budget-cat-${itemizedMismatches[0].id}` : "budget-remaining",
  };

  // 2. Room Exclusivity
  const exclusiveItems = schedule.items.filter(item => item.exclusive);
  const resources = [...new Set(schedule.items.map(item => item.resource.trim()).filter(Boolean))];
  const overlaps: Array<{ a: string; b: string; resource: string; id: string }> = [];
  for (let i = 0; i < schedule.items.length; i++) {
    const a = schedule.items[i];
    for (let j = i + 1; j < schedule.items.length; j++) {
      const b = schedule.items[j];
      if (
        (a.exclusive || b.exclusive) &&
        norm(a.resource) === norm(b.resource) &&
        a.start < b.end &&
        b.start < a.end
      ) {
        overlaps.push({ a: a.title, b: b.title, resource: a.resource, id: a.id });
      }
    }
  }
  const underCapacity = schedule.items.filter(item => item.capacity !== null && item.capacity < requirements.guests);
  const scheduleIssues = collectSectionIssues(plan, "schedule");
  const scheduleStatus: AgentCheckStatus =
    overlaps.length > 0 || underCapacity.length > 0 || scheduleIssues.some(i => i.severity === "high")
      ? "failed"
      : scheduleIssues.length > 0
        ? "warning"
        : "passed";

  const scheduleCheck: AgentCheckItem = {
    id: "room-exclusivity",
    label: "Room Exclusivity",
    badge:
      overlaps.length > 0
        ? `${overlaps.length} clash${overlaps.length > 1 ? "es" : ""}`
        : underCapacity.length > 0
          ? "Capacity"
          : scheduleIssues.length > 0
            ? "Review"
            : "Clear",
    status: scheduleStatus,
    source: "Deterministic + Devil’s Advocate",
    summary:
      overlaps.length === 0 && scheduleStatus === "passed"
        ? `Zero exclusive room conflicts across ${schedule.items.length} scheduled slots.`
        : `Detected ${overlaps.length} exclusivity overlap(s) or schedule warning(s).`,
    details: [
      `Exclusive bookings: ${exclusiveItems.length} of ${schedule.items.length} activities checked across ${resources.length || 1} shared resource(s) (${resources.slice(0, 3).join(", ") || "Main venue"}).`,
      overlaps.length === 0
        ? "No overlapping exclusive resource intervals detected."
        : `Overlaps: ${overlaps.map(o => `${o.a} vs ${o.b} on ${o.resource}`).join("; ")}.`,
      underCapacity.length === 0
        ? `Venue capacity validated for ${requirements.guests.toLocaleString()} guests.`
        : `Capacity shortfall in: ${underCapacity.map(i => `${i.title} (${i.capacity})`).join(", ")}.`,
    ],
    issues: scheduleIssues,
    tab: "Schedule",
    highlightId: overlaps[0]
      ? `schedule-item-${overlaps[0].id}`
      : scheduleIssues[0]?.affectedIds[0]
        ? `schedule-item-${scheduleIssues[0].affectedIds[0]}`
        : schedule.items[0]
          ? `schedule-item-${schedule.items[0].id}`
          : undefined,
  };

  // 3. Pre-Event Deadlines
  const scheduleById = new Map(schedule.items.map(item => [item.id, item]));
  const incompleteTasks = checklist.items.filter(task => !task.completed);
  const completedTasks = checklist.items.filter(task => task.completed);
  const lateTasks = incompleteTasks.filter(task => {
    const linked = task.activityId ? scheduleById.get(task.activityId) : undefined;
    return (task.activityId && !linked) || task.deadline >= (linked?.start ?? `${requirements.date}T23:59`);
  });
  const checklistIssues = collectSectionIssues(plan, "checklist");
  const deadlineStatus: AgentCheckStatus =
    lateTasks.length > 0 || checklistIssues.some(i => i.severity === "high")
      ? "failed"
      : checklistIssues.length > 0
        ? "warning"
        : "passed";

  const deadlineCheck: AgentCheckItem = {
    id: "pre-event-deadlines",
    label: "Pre-Event Deadlines",
    badge:
      lateTasks.length > 0
        ? `${lateTasks.length} late`
        : checklistIssues.length > 0
          ? "Review"
          : `${completedTasks.length} done`,
    status: deadlineStatus,
    source: "Deterministic + Devil’s Advocate",
    summary:
      deadlineStatus === "passed"
        ? `All ${incompleteTasks.length} pending tasks have valid pre-event deadlines.`
        : `${lateTasks.length || checklistIssues.length} task deadline or checklist requirement flagged.`,
    details: [
      lateTasks.length === 0
        ? `Lead-time check: ${incompleteTasks.length} open and ${completedTasks.length} completed tasks precede linked activities.`
        : `Deadline conflict in: ${lateTasks.map(t => t.title).join(", ")}.`,
      `Vendor & compliance readiness: ${checklist.vendors.length} vendor brief(s)${requirements.dietary ? ` · ${checklist.dietaryActions.length} dietary step(s)` : ""}${requirements.accessibility ? ` · ${checklist.accessibilityActions.length} accessibility step(s)` : ""}.`,
    ],
    issues: checklistIssues,
    tab: "Checklist",
    highlightId: lateTasks[0]
      ? `task-item-${lateTasks[0].id}`
      : checklistIssues[0]?.affectedIds[0]
        ? `task-item-${checklistIssues[0].affectedIds[0]}`
        : checklist.items[0]
          ? `task-item-${checklist.items[0].id}`
          : undefined,
  };

  // 4. Locked Protection
  const lockedSchedule = schedule.items.filter(item => item.locked);
  const lockedTasks = checklist.items.filter(item => item.locked);
  const protectedUnique = lockedSchedule.length + lockedTasks.length + completedTasks.filter(t => !t.locked).length;
  const lockedCheck: AgentCheckItem = {
    id: "locked-protection",
    label: "Locked Protection",
    badge: protectedUnique > 0 ? `${protectedUnique} guarded` : "Ready",
    status: protectedUnique > 0 ? "passed" : "neutral",
    source: "Replan & Restore Guardrail",
    summary:
      protectedUnique > 0
        ? `${protectedUnique} locked or completed commitment(s) are shielded from AI replans and version restores.`
        : "Lock any schedule activity or task to preserve it during What If? AI replanning.",
    details: [
      `Locked schedule slots (${lockedSchedule.length}): ${lockedSchedule.length ? lockedSchedule.slice(0, 4).map(i => i.title).join(", ") : "None locked yet"}.`,
      `Protected tasks (${lockedTasks.length} locked, ${completedTasks.length} completed): ${lockedTasks.length || completedTasks.length ? [...lockedTasks, ...completedTasks].slice(0, 4).map(t => t.title).join(", ") : "None protected yet"}.`,
      `Guardrail rule: AI replans and version restores automatically carry forward locked and completed commitments.`,
    ],
    tab: lockedSchedule.length > 0 ? "Schedule" : "Checklist",
    highlightId: lockedSchedule[0]
      ? `schedule-item-${lockedSchedule[0].id}`
      : lockedTasks[0]
        ? `task-item-${lockedTasks[0].id}`
        : undefined,
  };

  // 5. Audit Status
  const totalFindings = plan.validationIssues.length + plan.audit.issues.length;
  const lastAuditorNote = activity.findLast(item => item.agent === "auditor")?.message;
  const auditStatus: AgentCheckStatus =
    plan.status === "approved" && plan.audit.approved && totalFindings === 0
      ? "passed"
      : plan.status === "edited" && totalFindings === 0
        ? "warning"
        : "failed";

  const auditDetails: string[] = [
    plan.audit.approved
      ? "Devil’s Advocate verdict: Independent feasibility audit passed."
      : "Devil’s Advocate verdict: Independent audit flagged issues requiring review.",
    `Deterministic validator: ${plan.validationIssues.length} structural issue(s) recorded.`,
    `Revision loop: ${plan.revisions.length} of max 2 correction rounds executed (Plan v${plan.version}).`,
  ];
  if (lastAuditorNote) auditDetails.push(`Latest auditor log: ${lastAuditorNote}`);
  for (const rec of plan.audit.recommendations.slice(0, 2)) {
    auditDetails.push(`Recommendation: ${rec}`);
  }

  const auditCheck: AgentCheckItem = {
    id: "audit-status",
    label: "Audit Status",
    badge:
      plan.status === "approved" && totalFindings === 0
        ? "Verified"
        : plan.status === "edited" && totalFindings === 0
          ? "Edited"
          : `${totalFindings || 1} finding${totalFindings === 1 ? "" : "s"}`,
    status: auditStatus,
    source: "Devil’s Advocate + Validator",
    summary:
      auditStatus === "passed"
        ? `Version ${plan.version} passed both independent Devil’s Advocate audit and deterministic checks.`
        : auditStatus === "warning"
          ? `Plan edited since its last audit — review or re-audit in What If? if major details changed.`
          : `${totalFindings} unresolved audit or validation finding(s) on version ${plan.version}.`,
    details: auditDetails,
    issues: [...plan.validationIssues.map(i => ({ ...i, source: "Deterministic validator" })), ...plan.audit.issues.map(i => ({ ...i, source: "Devil’s Advocate" }))],
    tab: "Risks & audit",
    highlightId: "audit-findings",
  };

  return [budgetCheck, scheduleCheck, deadlineCheck, lockedCheck, auditCheck];
}

export function evaluateActivityChecks(activity: Activity[]): AgentCheckItem[] {
  const sectionCheck = (section: "budget" | "schedule" | "checklist", id: string, label: string): AgentCheckItem => {
    const entries = activity.filter(item => item.section === section);
    const latest = entries.at(-1);
    const hasIssue = entries.some(item => item.kind === "issue");
    const status: AgentCheckStatus = !latest
      ? "neutral"
      : latest.kind === "issue" || latest.status === "rejected" || latest.status === "failed"
        ? "failed"
        : latest.kind === "revision" || latest.status === "revising"
          ? "warning"
          : latest.kind === "completed" || latest.kind === "revised"
            ? "passed"
            : "neutral";
    const badge = !latest
      ? "Queued"
      : latest.kind === "issue"
        ? "Flagged"
        : latest.kind === "revision" || latest.status === "revising"
          ? "Revising"
          : latest.kind === "completed" || latest.kind === "revised"
            ? "Checked"
            : "Working";
    return {
      id,
      label,
      badge,
      status,
      source: "Live Multi-Agent Stream",
      summary: latest?.message ?? `Waiting for Workhorse & Devil’s Advocate ${label.toLowerCase()} handoff.`,
      details: entries.length
        ? entries.slice(-4).map(e => `${personas[e.agent].name} (${e.kind}): ${e.message}`)
        : [`No ${label.toLowerCase()} events logged yet.`],
      ...(hasIssue ? { summary: `Revision loop triggered during ${label.toLowerCase()} check.` } : {}),
    };
  };

  const auditEntries = activity.filter(item => item.agent === "auditor");
  const finalItem = activity.findLast(item => item.kind === "finalized");
  const auditStatus: AgentCheckStatus = !auditEntries.length
    ? "neutral"
    : finalItem?.status === "completed"
      ? "passed"
      : finalItem?.status === "rejected" || auditEntries.some(a => a.kind === "issue")
        ? "warning"
        : "neutral";

  return [
    sectionCheck("budget", "budget-balance", "Budget Balance"),
    sectionCheck("schedule", "room-exclusivity", "Room Exclusivity"),
    sectionCheck("checklist", "pre-event-deadlines", "Pre-Event Deadlines"),
    {
      id: "audit-status",
      label: "Audit Status",
      badge: finalItem?.status === "completed" ? "Verified" : finalItem ? "Review" : auditEntries.length ? "Auditing" : "Standby",
      status: auditStatus,
      source: "Devil’s Advocate",
      summary: finalItem?.message ?? auditEntries.at(-1)?.message ?? "Devil’s Advocate awaits completed draft sections.",
      details: auditEntries.length
        ? auditEntries.slice(-4).map(e => `${e.kind}: ${e.message}`)
        : ["Independent audit has not started yet."],
    },
  ];
}

export function AgentCheckStrip({
  plan,
  expenses,
  activity = [],
  onNavigateTab,
  onHighlight,
  focusIds,
  title = "Agent verification checks",
}: {
  plan?: Plan;
  expenses?: RecordedExpense[];
  activity?: Activity[];
  onNavigateTab?: (tab: DashboardTab) => void;
  onHighlight?: (id: string) => void;
  focusIds?: AgentCheckId[];
  title?: string;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const allChecks = plan ? evaluatePlanChecks(plan, expenses, activity) : evaluateActivityChecks(activity);
  const checks = focusIds?.length ? allChecks.filter(c => focusIds.includes(c.id as AgentCheckId)) : allChecks;
  const activeCheck = checks.find(c => c.id === openId) ?? null;

  useEffect(() => {
    if (!openId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openId]);

  if (!checks.length) return null;

  return (
    <div className="my-3 rounded-xl border border-[#3a334e] bg-[#161321]/90 p-3" role="region" aria-label={title}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[#d4c4ef]">
          <ShieldCheck size={14} className="text-[#c7fa58]" />
          {title}
        </span>
        <span className="text-[11px] text-[#a79cc0]">Click any check pill to inspect findings</span>
      </div>

      <div className="flex flex-wrap gap-2">
        {checks.map(check => {
          const palette = checkStatusStyle(check.status);
          const isOpen = openId === check.id;
          return (
            <button
              key={check.id}
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpenId(prev => (prev === check.id ? null : check.id))}
              className="inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold transition-all duration-200 hover:-translate-y-0.5"
              style={{
                border: palette.border,
                background: palette.background,
                color: palette.color,
                boxShadow: isOpen ? `0 0 0 2px ${palette.dot}44, 0 8px 20px rgba(0,0,0,0.35)` : "none",
              }}
            >
              <CheckStatusIcon id={check.id} status={check.status} />
              <span className="truncate">{check.label}</span>
              <span
                className="rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                style={{ background: palette.badgeBg, color: palette.color }}
              >
                {check.badge}
              </span>
              <ChevronDown
                size={12}
                style={{
                  transform: isOpen ? "rotate(180deg)" : "rotate(0deg)",
                  transition: "transform 180ms ease",
                }}
              />
            </button>
          );
        })}
      </div>

      {activeCheck && (() => {
        const palette = checkStatusStyle(activeCheck.status);
        return (
          <div
            role="region"
            aria-label={`${activeCheck.label} details`}
            className="mt-3 rounded-xl p-3.5 text-xs"
            style={{
              background: "#1b1729",
              border: palette.border,
              boxShadow: "0 14px 34px rgba(6, 4, 15, 0.55)",
              animation: "settle-in 200ms ease-out both",
            }}
          >
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#342e47] pb-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm text-[#f5f3ff]">{activeCheck.label}</strong>
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold"
                    style={{ background: palette.badgeBg, color: palette.color }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: palette.dot }} />
                    {activeCheck.badge}
                  </span>
                  <span className="text-[11px] text-[#a79cc0]">{activeCheck.source}</span>
                </div>
                <div className="mt-1 text-xs text-[#dfd4f4]">{activeCheck.summary}</div>
              </div>
              <button
                type="button"
                aria-label="Close check details"
                onClick={() => setOpenId(null)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#453b5c] bg-[#251f36] text-[#d5c8ee] hover:bg-[#342a4b]"
              >
                <X size={14} />
              </button>
            </div>

            <ul className="mt-2.5 space-y-1.5 pl-4 text-[#cfc4e6] list-disc">
              {activeCheck.details.map((line, index) => (
                <li key={index} className="leading-relaxed">
                  {line}
                </li>
              ))}
            </ul>

            {activeCheck.issues && activeCheck.issues.length > 0 && (
              <div className="mt-2.5 space-y-1.5 rounded-lg border border-[#6a414c] bg-[#2a1a22] p-2.5">
                <div className="font-semibold text-[#ffb9b0]">
                  Audit &amp; deterministic findings ({activeCheck.issues.length})
                </div>
                {activeCheck.issues.slice(0, 4).map((issue, idx) => (
                  <div key={idx} className="border-t border-[#4b2d36] pt-1.5 first:border-t-0 first:pt-0">
                    <div className="font-medium text-[#ffe5e0]">
                      [{issue.source} · {issue.severity}] {issue.explanation}
                    </div>
                    <div className="text-[#d9b8b4]">Fix: {issue.correction}</div>
                  </div>
                ))}
              </div>
            )}

            {onNavigateTab && activeCheck.tab && (
              <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onNavigateTab(activeCheck.tab!);
                    if (activeCheck.highlightId) onHighlight?.(activeCheck.highlightId);
                    setOpenId(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
                  style={{
                    background: "#c7fa58",
                    color: "#151a0c",
                  }}
                >
                  Jump to {activeCheck.tab} <ArrowRight size={13} />
                </button>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}

export function AgentPanel({
  activity,
  busy,
  cancel,
  plan,
  expenses,
  onNavigateTab,
  onHighlight,
}: {
  activity: Activity[];
  busy: boolean;
  cancel?: () => void;
  plan?: Plan;
  expenses?: RecordedExpense[];
  onNavigateTab?: (tab: DashboardTab) => void;
  onHighlight?: (id: string) => void;
}) {
  const snapshot = activity.at(-1);
  const focus = busy ? snapshot?.agent ?? "mastermind" : undefined;
  const sections = [["budget", "Budget"], ["schedule", "Schedule"], ["checklist", "Checklist & vendors"]] as const;
  return (
    <aside className="card agents-card">
      <div className="section-heading">
        <div className="tile">
          <Pulse size={20} />
        </div>
        <div className="min-w-0 flex-1">
          <h2>Agent workspace</h2>
          <p>{busy ? "Follow the live handoffs." : "Review the agent handoffs and checks."}</p>
        </div>
        {activity.length > 0 && (
          <span
            className="rounded-full border px-2.5 py-1 text-[11px] font-semibold"
            style={{
              borderColor: busy ? "#7ea33f" : "#4a3e63",
              background: busy ? "rgba(44, 56, 33, 0.8)" : "rgba(38, 32, 54, 0.8)",
              color: busy ? "#d8fc7c" : "#d5c7ef",
            }}
          >
            {busy ? "Live handoff" : `${activity.length} events`}
          </span>
        )}
      </div>

      <div
        className="workflow"
        aria-label="Mastermind delegates to Workhorse. Devil’s Advocate audits and sends corrections back to Workhorse."
      >
        {agentIds.map((id, index) => {
          const agent = personas[id];
          const latest = activity.findLast(item => item.agent === id);
          const status = latest?.status ?? "waiting";
          const greeting = activity.findLast(item => item.agent === id && agentGreeting(item));
          return (
            <div className="agent-step" key={id}>
              {index > 0 && (
                <div className="agent-handoff" data-active={focus === id}>
                  <ArrowRight size={14} />
                </div>
              )}
              <article className={`agent agent-stage stage-${status}`} data-agent={id} data-active={focus === id}>
                <div className="agent-stage-head">
                  <div className="agent-mascot">
                    <Mascot agent={id} size="card" />
                  </div>
                  <div>
                    <strong>{agent.name}</strong>
                    <small>{agent.role}</small>
                  </div>
                </div>
                <span className={`status ${status}`}>
                  {status === "completed" && <Check size={11} />} {status}
                </span>
                {greeting && (
                  <p key={greeting.at} className="agent-greeting">
                    {agentGreeting(greeting)}
                  </p>
                )}
                {latest && (
                  <p key={latest.at + latest.message} className="agent-stage-message">
                    {latest.message}
                  </p>
                )}
              </article>
            </div>
          );
        })}
      </div>

      {activity.some(item => item.section) && (
        <div className="agent-sections">
          {sections.map(([id, title]) => {
            const latest = activity.findLast(item => item.section === id);
            const status =
              !busy && snapshot?.kind === "finalized" && snapshot.status === "completed"
                ? "Ready"
                : !latest
                  ? "Waiting"
                  : latest.kind === "issue"
                    ? "Review needed"
                    : latest.kind === "revision" || (latest.status === "revising" && latest.kind === "started")
                      ? "Revising"
                      : latest.kind === "completed" || latest.kind === "revised"
                        ? "Draft ready"
                        : latest.kind === "assigned"
                          ? "Queued"
                          : "Working";
            return (
              <div key={id} data-status={status}>
                <strong>{title}</strong>
                <span>{status}</span>
              </div>
            );
          })}
        </div>
      )}

      {(plan || activity.length > 0) && (
        <AgentCheckStrip
          plan={plan}
          expenses={expenses}
          activity={activity}
          onNavigateTab={onNavigateTab}
          onHighlight={onHighlight}
          title={plan ? "Audit & guardrail checks" : "Live agent checks"}
        />
      )}

      <div className={`feedback ${busy && snapshot?.status === "revising" ? "feedback-active" : ""}`}>
        <RotateCcw size={14} /> Audit findings loop back to Workhorse.
      </div>
      {busy && cancel && (
        <div className="activity-head">
          <button className="text-button" onClick={cancel}>
            Cancel run
          </button>
        </div>
      )}
      {busy && activity.length > 0 && (
        <div className="live-activity-window" role="log" aria-label="Latest agent actions" aria-live="polite">
          <h3>
            Live activity <span>{activity.length} updates</span>
          </h3>
          <ol>
            {activity
              .slice(-4)
              .reverse()
              .map((item, index) => (
                <li key={`${item.at}-${item.message}-${index}`}>
                  <span className="live-activity-dot" data-status={item.status} />
                  <div>
                    <strong>{personas[item.agent].name}</strong>
                    <p>{item.message}</p>
                  </div>
                  <time dateTime={item.at} suppressHydrationWarning>
                    {new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                  </time>
                </li>
              ))}
          </ol>
        </div>
      )}
      {activity.length > 0 && (
        <details className="line-details activity-details">
          <summary>Agent execution details ({activity.length})</summary>
          <ol className="activity" role="log" aria-label="Agent activity" aria-live="polite">
            {[...activity].reverse().map((item, index) => (
              <li key={activity.length - index}>
                <time dateTime={item.at} suppressHydrationWarning>
                  {new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                </time>
                <div>
                  <strong>{personas[item.agent].name}</strong>
                  <p>{item.message}</p>
                </div>
              </li>
            ))}
          </ol>
        </details>
      )}
    </aside>
  );
}
