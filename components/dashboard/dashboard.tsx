"use client";

import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  CircleCheck,
  ClipboardList,
  Clock,
  Download,
  FlaskConical,
  LockKeyhole,
  Mic,
  Pencil,
  Printer,
  Trash2,
  Users,
  Wallet,
} from "lucide-react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AgentCheckStrip, AgentPanel } from "../agents/activity";
import { useAssistant } from "../assistant/assistant-provider";
import { BudgetManager, TimelineManager, setTaskCompletion } from "./management";
import { PlanEvidence } from "./plan-evidence";
import { ReplanRequest, type Activity, type Plan, type Replan } from "@/lib/schemas/plan";
import { exportEvent, replacePlan, type LocalEvent } from "@/lib/storage/events";
import { dateLabel, localDate, money, toMinor } from "@/lib/utils/format";
import { validatePlan } from "@/lib/validation/plan";

const tabs = ["Overview", "Budget", "Schedule", "Checklist", "Risks & audit", "Vendors", "What If?"] as const;
export type Tab = typeof tabs[number];
const statusLabels = { approved: "Approved", "needs-review": "Needs review", edited: "Edited since audit" };
const chartColors = ["#c7fa58", "#b596f2", "#56a38d", "#dfad72", "#816eac", "#ffab9d", "#81ad60", "#c46891"];

function durationMinutes(start: string, end: string) {
  const mins = Math.round((Date.parse(end + "Z") - Date.parse(start + "Z")) / 60_000);
  return Number.isFinite(mins) && mins > 0 ? mins : 0;
}

function truncateLabel(value: string, max = 12) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function Status({ plan }: { plan: Plan }) {
  return (
    <span className={`status ${plan.status === "approved" ? "completed" : "rejected"}`}>
      {statusLabels[plan.status]}
    </span>
  );
}

function Findings({ plan }: { plan: Plan }) {
  return (
    <>
      {!plan.risks.length && !plan.audit.issues.length && !plan.validationIssues.length && (
        <p className="muted">No findings are recorded for this plan.</p>
      )}
      <ul className="finding-list">
        {plan.risks.map(risk => (
          <li key={risk.id}>
            <strong>{risk.title}</strong>
            <span className="status">{risk.severity}</span>
            <p>{risk.explanation}</p>
            <p>{risk.mitigation}</p>
          </li>
        ))}
        {[...plan.validationIssues, ...plan.audit.issues].map((issue, index) => (
          <li key={index}>
            <strong>{issue.explanation}</strong>
            <span className="status rejected">{issue.severity}</span>
            <p>{issue.correction}</p>
          </li>
        ))}
      </ul>
      {plan.audit.recommendations.length > 0 && (
        <>
          <h3>Recommendations</h3>
          <ul className="bullets">
            {plan.audit.recommendations.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Report({ event }: { event: LocalEvent }) {
  const { plan, name } = event;
  const currency = plan.requirements.currency;
  return (
    <article className="print-report">
      <h1>{name}</h1>
      <p>
        {plan.requirements.type} · {plan.requirements.date} · {plan.requirements.guests} guests ·{" "}
        {money(plan.requirements.budget, currency)}
      </p>
      <p>{plan.overview}</p>
      <h2>Budget estimates and actual expenses</h2>
      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>Planned</th>
            <th>Actual</th>
          </tr>
        </thead>
        <tbody>
          {plan.budget.categories.map(category => (
            <tr key={category.id}>
              <td>{category.name}</td>
              <td>{money(category.total, currency)}</td>
              <td>
                {money(
                  event.expenses
                    .filter(item => item.categoryId === category.id)
                    .reduce((sum, item) => sum + item.amount, 0),
                  currency,
                )}
              </td>
            </tr>
          ))}
          <tr>
            <td>Total recorded</td>
            <td>{money(plan.budget.categories.reduce((sum, category) => sum + category.total, 0), currency)}</td>
            <td>{money(event.expenses.reduce((sum, item) => sum + item.amount, 0), currency)}</td>
          </tr>
        </tbody>
      </table>
      <h2>Schedule</h2>
      <ul>
        {[...plan.schedule.items]
          .sort((a, b) => a.start.localeCompare(b.start))
          .map(item => (
            <li key={item.id}>
              {item.start.replace("T", " ")}–{item.end.slice(11)} · {item.title}
            </li>
          ))}
      </ul>
      <h2>Checklist</h2>
      <ul>
        {[...plan.checklist.items]
          .sort((a, b) => a.deadline.localeCompare(b.deadline))
          .map(item => (
            <li key={item.id}>
              {item.completed ? "✓" : "○"} {item.title} · {item.deadline.replace("T", " ")} · {item.priority}
            </li>
          ))}
      </ul>
      <h2>Risks and validation</h2>
      <Status plan={plan} />
      <Findings plan={plan} />
    </article>
  );
}

export function PlanDiff({ before, after }: { before: Plan; after: Plan }) {
  function changes<T extends { id: string }>(old: T[], next: T[], summary: (item: T) => string) {
    const nextIds = new Set(next.map(item => item.id));
    const previous = new Map(old.map(item => [item.id, item]));
    return [
      ...old.filter(item => !nextIds.has(item.id)).map(item => `Removed · ${summary(item)}`),
      ...next.flatMap(item => {
        const last = previous.get(item.id);
        if (!last) return [`Added · ${summary(item)}`];
        return JSON.stringify(last) === JSON.stringify(item)
          ? []
          : [`Updated · ${summary(last)} → ${summary(item)}`];
      }),
    ];
  }
  const currency = after.requirements.currency;
  const delta = [
    [
      "Budget categories",
      changes(
        before.budget.categories,
        after.budget.categories,
        category => `${category.name} (${money(category.total, currency)})`,
      ),
    ],
    [
      "Schedule",
      changes(
        before.schedule.items,
        after.schedule.items,
        item => `${item.title} (${item.start.replace("T", " ")}–${item.end.slice(11)})`,
      ),
    ],
    [
      "Checklist",
      changes(
        before.checklist.items,
        after.checklist.items,
        task => `${task.title} (${task.deadline.replace("T", " ")})`,
      ),
    ],
    ["Risks", changes(before.risks, after.risks, risk => risk.title)],
  ] as const;
  return (
    <>
      <dl className="metric-list">
        <div>
          <dt>Total budget</dt>
          <dd>
            {money(before.requirements.budget, currency)} → {money(after.requirements.budget, currency)}
          </dd>
        </div>
        <div>
          <dt>Guests</dt>
          <dd>
            {before.requirements.guests} → {after.requirements.guests}
          </dd>
        </div>
        <div>
          <dt>Event date</dt>
          <dd>
            {before.requirements.date} → {after.requirements.date}
          </dd>
        </div>
      </dl>
      {delta.map(([title, items]) => (
        <div className="diff" key={title}>
          <h3>{title}</h3>
          {items.length ? (
            <ul className="bullets">
              {items.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">No changes</p>
          )}
        </div>
      ))}
      <h3>Audit findings</h3>
      <Findings plan={after} />
    </>
  );
}

function OverviewAnalyticsStrip({
  event,
  setTab,
}: {
  event: LocalEvent;
  setTab: (tab: Tab) => void;
}) {
  const [activePhase, setActivePhase] = useState<"all" | "setup" | "event" | "cleanup">("all");
  const { plan, expenses } = event;
  const { requirements } = plan;
  const currency = requirements.currency;

  // 1. Category split chart data
  const categoryData = plan.budget.categories.map((cat, index) => {
    const actual = expenses.filter(e => e.categoryId === cat.id).reduce((sum, e) => sum + e.amount, 0);
    return {
      id: cat.id,
      name: cat.name,
      shortName: truncateLabel(cat.name, 10),
      total: cat.total,
      actual,
      color: chartColors[index % chartColors.length],
    };
  });
  const totalSpent = expenses.reduce((sum, e) => sum + e.amount, 0);

  // 2. Phase timeline slots (Setup -> Event -> Cleanup)
  const sortedSchedule = [...plan.schedule.items].sort((a, b) => a.start.localeCompare(b.start));
  const phaseMeta = (["setup", "event", "cleanup"] as const).map(phase => {
    const items = sortedSchedule.filter(item => item.phase === phase);
    const minutes = items.reduce((sum, item) => sum + durationMinutes(item.start, item.end), 0);
    return {
      phase,
      label: phase === "setup" ? "Setup" : phase === "event" ? "Event" : "Cleanup",
      count: items.length,
      minutes,
      color: phase === "setup" ? "#b596f2" : phase === "event" ? "#c7fa58" : "#56a38d",
    };
  });
  const totalMinutes = phaseMeta.reduce((sum, p) => sum + p.minutes, 0);
  const visibleSlots = sortedSchedule.filter(item => activePhase === "all" || item.phase === activePhase);
  const scheduleIssues = new Set(
    plan.validationIssues.filter(i => i.section === "schedule").flatMap(i => i.affectedIds),
  );

  // 3. Checklist completion ring & priorities
  const totalTasks = plan.checklist.items.length;
  const completedTasks = plan.checklist.items.filter(item => item.completed).length;
  const progress = totalTasks > 0 ? Math.round((completedTasks * 100) / totalTasks) : 0;
  const ringRadius = 38;
  const circumference = 2 * Math.PI * ringRadius;
  const strokeDashoffset = circumference - (progress / 100) * circumference;

  const priorities = (["high", "medium", "low"] as const).map(level => {
    const group = plan.checklist.items.filter(item => item.priority === level);
    const done = group.filter(item => item.completed).length;
    return {
      level,
      label: level === "high" ? "High" : level === "medium" ? "Medium" : "Low",
      total: group.length,
      done,
      pct: group.length > 0 ? Math.round((done / group.length) * 100) : 0,
      color: level === "high" ? "#ffab9d" : level === "medium" ? "#dfad72" : "#56a38d",
    };
  });

  const nextPendingTask = [...plan.checklist.items]
    .filter(item => !item.completed)
    .sort((a, b) => a.deadline.localeCompare(b.deadline))[0];

  return (
    <section
      aria-label="Overview analytics"
      className="my-4 grid grid-cols-1 gap-4 lg:grid-cols-3"
      style={{ animation: "settle-in 240ms ease-out both" }}
    >
      {/* Card 1: Animated Category Split BarChart */}
      <article className="card min-w-0 p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <strong className="block text-sm font-bold text-[#f5f3ff]">Budget category split</strong>
            <span className="text-[11px] text-[#b1acbf]">
              {categoryData.length} {categoryData.length === 1 ? "category" : "categories"} ·{" "}
              {money(totalSpent, currency)} spent
            </span>
          </div>
          <button
            type="button"
            aria-label="Inspect Budget split"
            onClick={() => setTab("Budget")}
            className="inline-flex items-center gap-1 rounded-lg border border-[#443a5c] bg-[#211c31] px-2.5 py-1 text-[11px] font-semibold text-[#dfd2f8] hover:border-[#7c5eb2] hover:bg-[#2d2444]"
          >
            View split <ArrowRight size={12} />
          </button>
        </div>

        {categoryData.some(cat => cat.total > 0) ? (
          <div style={{ width: "100%", height: 185, minWidth: 0 }}>
            <ResponsiveContainer width="100%" height={185} minWidth={0} initialDimension={{ width: 280, height: 185 }}>
              <BarChart data={categoryData} layout="vertical" margin={{ top: 4, right: 12, left: 2, bottom: 4 }}>
                <XAxis type="number" hide />
                <YAxis
                  type="category"
                  dataKey="shortName"
                  width={88}
                  tick={{ fill: "#d9cef0", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  isAnimationActive={false}
                  cursor={{ fill: "rgba(208, 171, 255, 0.08)" }}
                  formatter={(value, name) => [money(Number(value ?? 0), currency), String(name ?? "")]}
                  labelFormatter={(_, payload) => String(payload?.[0]?.payload?.name ?? "")}
                />
                <Bar
                  dataKey="total"
                  name="Planned"
                  radius={[0, 6, 6, 0]}
                  maxBarSize={20}
                  isAnimationActive={true}
                  animationDuration={550}
                  animationEasing="ease-out"
                >
                  {categoryData.map(entry => (
                    <Cell key={entry.id} fill={entry.color} />
                  ))}
                </Bar>
                {totalSpent > 0 && (
                  <Bar
                    dataKey="actual"
                    name="Actual"
                    radius={[0, 4, 4, 0]}
                    maxBarSize={10}
                    isAnimationActive={true}
                    animationDuration={550}
                    animationEasing="ease-out"
                  >
                    {categoryData.map(entry => (
                      <Cell key={entry.id} fill={entry.actual > entry.total ? "#ffab9d" : "#7ee0c6"} />
                    ))}
                  </Bar>
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="muted text-xs">No budget categories allocated yet.</p>
        )}
      </article>

      {/* Card 2: Phase Timeline Bar (Setup -> Event -> Cleanup) */}
      <article className="card min-w-0 p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <strong className="block text-sm font-bold text-[#f5f3ff]">Schedule phases</strong>
            <span className="text-[11px] text-[#b1acbf]">
              {sortedSchedule.length} slots · {totalMinutes} min planned
            </span>
          </div>
          <button
            type="button"
            aria-label="Inspect Schedule timeline"
            onClick={() => setTab("Schedule")}
            className="inline-flex items-center gap-1 rounded-lg border border-[#443a5c] bg-[#211c31] px-2.5 py-1 text-[11px] font-semibold text-[#dfd2f8] hover:border-[#7c5eb2] hover:bg-[#2d2444]"
          >
            View slots <ArrowRight size={12} />
          </button>
        </div>

        {/* Setup -> Event -> Cleanup Header Flow */}
        <div className="mb-2 flex flex-wrap items-center gap-1 text-[11px]" role="group" aria-label="Schedule phase breakdown">
          {phaseMeta.map((p, idx) => {
            const isSelected = activePhase === p.phase;
            return (
              <span key={p.phase} className="inline-flex items-center gap-1">
                {idx > 0 && <ArrowRight size={11} className="text-[#7e729b]" aria-hidden="true" />}
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setActivePhase(prev => (prev === p.phase ? "all" : p.phase))}
                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold transition-colors"
                  style={{
                    borderColor: isSelected ? p.color : "#39334d",
                    background: isSelected ? "rgba(46, 38, 68, 0.9)" : "#1b1728",
                    color: "#e6ddf8",
                  }}
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
                  {p.label} ({p.count})
                </button>
              </span>
            );
          })}
        </div>

        {/* Proportional Animated Phase Bar */}
        <div className="mb-3 flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-[#241f34]" aria-hidden="true">
          {phaseMeta.map(p => {
            const share =
              totalMinutes > 0
                ? (p.minutes / totalMinutes) * 100
                : sortedSchedule.length > 0
                  ? (p.count / sortedSchedule.length) * 100
                  : 0;
            if (p.count === 0) return null;
            return (
              <div
                key={p.phase}
                style={{
                  width: `${Math.max(12, share)}%`,
                  background: p.color,
                  transition: "width 520ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              />
            );
          })}
        </div>

        {visibleSlots.length > 0 ? (
          <ul className="space-y-1.5">
            {visibleSlots.slice(0, 3).map(slot => {
              const hasIssue = scheduleIssues.has(slot.id);
              const dotColor =
                slot.phase === "setup" ? "#b596f2" : slot.phase === "event" ? "#c7fa58" : "#56a38d";
              return (
                <li
                  key={slot.id}
                  className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                  style={{
                    borderColor: hasIssue ? "#8d434c" : "#2f2942",
                    background: hasIssue ? "rgba(58, 27, 34, 0.55)" : "#181424",
                  }}
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <span className="h-2 w-2 flex-none rounded-full" style={{ background: dotColor }} />
                    <span className="truncate font-semibold text-[#f5f3ff]">{slot.title}</span>
                    {slot.locked && <LockKeyhole size={11} className="flex-none text-[#c7fa58]" />}
                  </span>
                  <span className="inline-flex flex-none items-center gap-1 text-[11px] text-[#bdb1d4]">
                    <Clock size={11} />
                    {slot.start.slice(11)}–{slot.end.slice(11)}
                  </span>
                </li>
              );
            })}
            {visibleSlots.length > 3 && (
              <li className="text-right text-[11px] text-[#a79cc0]">
                +{visibleSlots.length - 3} more {activePhase === "all" ? "slots" : `${activePhase} slots`}
              </li>
            )}
          </ul>
        ) : (
          <p className="muted text-xs">No slots in this phase.</p>
        )}
      </article>

      {/* Card 3: Checklist Completion Ring & Priority Breakdown */}
      <article className="card min-w-0 p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <strong className="block text-sm font-bold text-[#f5f3ff]">Checklist readiness</strong>
            <span className="text-[11px] text-[#b1acbf]">
              {plan.checklist.vendors.length} vendor brief{plan.checklist.vendors.length === 1 ? "" : "s"}
            </span>
          </div>
          <button
            type="button"
            aria-label="Inspect Checklist tasks"
            onClick={() => setTab("Checklist")}
            className="inline-flex items-center gap-1 rounded-lg border border-[#443a5c] bg-[#211c31] px-2.5 py-1 text-[11px] font-semibold text-[#dfd2f8] hover:border-[#7c5eb2] hover:bg-[#2d2444]"
          >
            View tasks <ArrowRight size={12} />
          </button>
        </div>

        <div className="mt-2 flex items-center gap-4">
          <div className="relative h-24 w-24 flex-none" aria-label={`Checklist ${progress}% complete`}>
            <svg viewBox="0 0 96 96" className="h-24 w-24" role="img" aria-label={`Completion ring ${progress}%`}>
              <circle cx="48" cy="48" r={ringRadius} fill="none" stroke="#2c263e" strokeWidth="9" />
              <circle
                cx="48"
                cy="48"
                r={ringRadius}
                fill="none"
                stroke={progress === 100 ? "#c7fa58" : "#b596f2"}
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                transform="rotate(-90 48 48)"
                style={{ transition: "stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)" }}
              />
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <strong className="text-base font-bold text-[#f5f3ff]">{progress}%</strong>
              <span className="text-[10px] text-[#b1acbf]">complete</span>
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            {priorities.map(p => (
              <div key={p.level}>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#dfd4f4]">{p.label} priority</span>
                  <span className="text-[#b1acbf]">
                    {p.done} of {p.total}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#2a243b]">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${p.pct}%`,
                      background: p.color,
                      transition: "width 500ms cubic-bezier(0.22, 1, 0.36, 1)",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-3 rounded-lg border border-[#312b44] bg-[#181424] px-2.5 py-1.5 text-[11px] text-[#c7badf]">
          {nextPendingTask ? (
            <span className="block truncate">
              Next due: <strong className="text-[#f5f3ff]">{nextPendingTask.title}</strong> (
              {nextPendingTask.deadline.replace("T", " ")})
            </span>
          ) : (
            <span className="text-[#c7fa58]">All checklist tasks completed!</span>
          )}
        </div>
      </article>
    </section>
  );
}

export function Dashboard({
  event,
  update,
  remove,
  replan,
  busy,
  activity,
  cancel,
  tab,
  setTab,
}: {
  event: LocalEvent;
  update: (event: LocalEvent) => void;
  remove: () => void;
  replan: (request: Replan) => Promise<Plan | undefined>;
  busy: boolean;
  activity: Activity[];
  cancel: () => void;
  tab: Tab;
  setTab: (tab: Tab) => void;
}) {
  const { toggleFloatingVoice, triggerHighlight } = useAssistant();
  const [proposal, setProposal] = useState<Plan>();
  const [renaming, setRenaming] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [showAnalytics, setShowAnalytics] = useState(false);
  const { plan } = event;
  const { requirements } = plan;
  const days = Math.round((Date.parse(requirements.date) - Date.parse(localDate())) / 86_400_000);
  const completed = plan.checklist.items.filter(item => item.completed).length;
  const progress = plan.checklist.items.length ? Math.round((completed * 100) / plan.checklist.items.length) : 0;
  const spent = event.expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const remaining = requirements.budget - spent;
  const locked = [...plan.schedule.items, ...plan.checklist.items].filter(
    item => item.locked || ("completed" in item && item.completed),
  );

  function editPlan(next: Plan) {
    const completionOnly =
      next.schedule === plan.schedule &&
      next.checklist.items.length === plan.checklist.items.length &&
      next.checklist.items.every(
        (item, index) =>
          JSON.stringify({ ...item, completed: false }) ===
          JSON.stringify({ ...plan.checklist.items[index], completed: false }),
      );
    const validationIssues = validatePlan(next);
    update({
      ...event,
      plan: { ...next, status: validationIssues.length ? "needs-review" : completionOnly ? plan.status : "edited", validationIssues },
    });
  }

  async function submitScenario(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    setFeedback("");
    const data = new FormData(form.currentTarget);
    const fields = Object.fromEntries(data);
    const parsed = ReplanRequest.safeParse({
      previous: plan,
      expenses: event.expenses,
      today: localDate(),
      request: fields.request,
      changes: {
        ...(fields.guests ? { guests: Number(fields.guests) } : {}),
        ...(fields.budget ? { budget: toMinor(String(fields.budget)) } : {}),
        ...(fields.date ? { date: fields.date } : {}),
        ...(fields.setting === "any" ? { setting: "" } : fields.setting ? { setting: fields.setting } : {}),
        ...(fields.priorities ? { priorities: fields.priorities } : {}),
      },
    });
    if (!parsed.success) {
      setFeedback("Describe a change or provide valid values for a new scenario.");
      return;
    }
    const revised = await replan(parsed.data);
    if (revised) setProposal(revised);
  }

  function restore(version: Plan) {
    const candidates = [...version.schedule.items, ...version.checklist.items];
    const compatible =
      version.requirements.currency === requirements.currency &&
      locked.every(item =>
        candidates.some(candidate => {
          if (candidate.id !== item.id) return false;
          if ("start" in item)
            return "start" in candidate && JSON.stringify({ ...candidate, locked: item.locked }) === JSON.stringify(item);
          return (
            "deadline" in candidate &&
            JSON.stringify({ ...candidate, locked: item.locked, completed: item.completed }) === JSON.stringify(item)
          );
        }),
      );
    if (!compatible) {
      setFeedback(
        "This version conflicts with a completed task or locked commitment. Review the version and commitments before restoring.",
      );
      return;
    }
    const restored = {
      ...version,
      version: plan.version + 1,
      createdAt: new Date().toISOString(),
      schedule: {
        ...version.schedule,
        items: version.schedule.items.map(
          item => plan.schedule.items.find(current => current.id === item.id && current.locked) ?? item,
        ),
      },
      checklist: {
        ...version.checklist,
        items: version.checklist.items.map(
          item => plan.checklist.items.find(current => current.id === item.id && (current.locked || current.completed)) ?? item,
        ),
      },
    };
    const validationIssues = validatePlan(restored);
    update(replacePlan(event, { ...restored, validationIssues, status: validationIssues.length ? "needs-review" : "edited" }));
    setFeedback(`Restored version ${version.version}. Recorded expenses are still available.`);
  }

  return (
    <>
      <div className="dashboard no-print">
        <div className="dashboard-heading">
          <div>
            <div className="event-label">
              {requirements.type} <Status plan={plan} />
            </div>
            {renaming ? (
              <form
                className="rename"
                onSubmit={form => {
                  form.preventDefault();
                  const name = String(new FormData(form.currentTarget).get("name")).trim();
                  if (name) {
                    update({ ...event, name });
                    setRenaming(false);
                  }
                }}
              >
                <input name="name" aria-label="Event name" required maxLength={100} defaultValue={event.name} />
                <button className="button primary">Save name</button>
                <button type="button" className="button outline" onClick={() => setRenaming(false)}>
                  Cancel
                </button>
              </form>
            ) : (
              <h1 className="page-title">
                {event.name}{" "}
                <button
                  className="icon-button"
                  disabled={busy || !!proposal}
                  aria-label="Rename event"
                  onClick={() => setRenaming(true)}
                >
                  <Pencil size={18} />
                </button>
              </h1>
            )}
            <p className="muted">
              {dateLabel(requirements.date)}
              {requirements.location && ` · ${requirements.location}`} · Version {plan.version}
            </p>
          </div>
          <div className="actions">
            <button
              type="button"
              className="button outline"
              onClick={() => {
                document.querySelector('[aria-label="Voice assistant"]')?.scrollIntoView({ behavior: "smooth", block: "start" });
                toggleFloatingVoice();
              }}
            >
              <Mic size={16} /> Voice update
            </button>
            <button className="button outline" onClick={() => exportEvent(event)}>
              <Download size={16} /> JSON
            </button>
            <button className="button outline" onClick={() => window.print()}>
              <Printer size={16} /> Print / PDF
            </button>
            <button
              aria-label="Delete event"
              className="icon-button danger"
              disabled={busy || !!proposal}
              onClick={() => {
                if (window.confirm(`Delete “${event.name}” and its versions from this browser?`)) remove();
              }}
            >
              <Trash2 size={19} />
            </button>
          </div>
        </div>
        <nav className="tabs" aria-label="Plan sections">
          {tabs.map(item => (
            <button
              key={item}
              aria-current={tab === item ? "page" : undefined}
              onClick={() => {
                setTab(item);
                setFeedback("");
              }}
              disabled={(busy || !!proposal) && item !== "What If?"}
            >
              {item === "What If?" && <FlaskConical size={16} />} {item}
            </button>
          ))}
        </nav>
        {feedback && (
          <p className="notice" role="status">
            {feedback}
          </p>
        )}

        {tab === "Overview" && (
          <>
            <div className="stats">
              <div className="card stat" data-highlight-id="stat-date">
                <CalendarDays size={19} />
                <span>Event countdown</span>
                <strong>{days > 0 ? `${days} days` : days === 0 ? "Today" : "Event passed"}</strong>
              </div>
              <div className="card stat" data-highlight-id="stat-budget">
                <Wallet size={19} />
                <span>Total budget</span>
                <strong>{money(requirements.budget, requirements.currency)}</strong>
                <small>{money(spent, requirements.currency)} spent</small>
                <small className={remaining < 0 ? "tracking-over-budget" : undefined}>
                  {money(Math.abs(remaining), requirements.currency)} {remaining < 0 ? "over budget" : "left"}
                </small>
              </div>
              <div className="card stat" data-highlight-id="stat-guests">
                <Users size={19} />
                <span>Guest count</span>
                <strong>{requirements.guests.toLocaleString()}</strong>
              </div>
              <div className="card stat" data-highlight-id="stat-tasks">
                <ClipboardList size={19} />
                <span>Tasks complete</span>
                <strong>
                  {completed}/{plan.checklist.items.length}
                </strong>
                <progress value={progress} max={100} aria-label="Checklist completion" />
              </div>
            </div>

            <AgentCheckStrip
              plan={plan}
              expenses={event.expenses}
              activity={activity}
              onNavigateTab={setTab}
              onHighlight={triggerHighlight}
              title="Plan checks"
            />

            <div className="dashboard-grid">
              <section className="card panel" aria-label="Quick checklist">
                <div className="panel-heading">
                  <h2>Checklist</h2>
                  <button type="button" className="text-button" onClick={() => setTab("Checklist")}>All tasks</button>
                </div>
                {plan.checklist.items.length ? (
                  <ul className="quick-task-list">
                    {plan.checklist.items.slice(0, 5).map(task => (
                      <li key={task.id}>
                        <label className="check">
                          <input type="checkbox" aria-label={`Complete ${task.title}`} checked={task.completed}
                            onChange={change => editPlan(setTaskCompletion(plan, task.id, change.target.checked))} />
                          <span>{task.title}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted">No tasks yet.</p>}
              </section>
              <section className="card panel">
                <h2>Event overview</h2>
                <p>{plan.overview}</p>
                {plan.assumptions.length > 0 && (
                  <>
                    <h3>Planning assumptions</h3>
                    <ul className="bullets">
                      {plan.assumptions.map((note, index) => (
                        <li key={index}>{note}</li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            </div>
            <details className="plan-checks" open={showAnalytics} onToggle={event => setShowAnalytics(event.currentTarget.open)}>
              <summary>Plan analytics <ChevronDown size={15} aria-hidden="true"/></summary>
              {showAnalytics && <OverviewAnalyticsStrip event={event} setTab={setTab} />}
            </details>
          </>
        )}

        {tab === "Budget" && (
          <BudgetManager event={event} update={update} onNavigateTab={setTab} onHighlight={triggerHighlight} />
        )}
        {tab === "Schedule" && (
          <TimelineManager
            key="schedule"
            plan={plan}
            update={editPlan}
            mode="schedule"
            onNavigateTab={setTab}
            onHighlight={triggerHighlight}
          />
        )}
        {tab === "Checklist" && (
          <TimelineManager
            key="checklist"
            plan={plan}
            update={editPlan}
            mode="checklist"
            onNavigateTab={setTab}
            onHighlight={triggerHighlight}
          />
        )}
        {tab === "Risks & audit" && (
          <>
            <div className="dashboard-grid">
              <section className="card panel" data-highlight-id="audit-findings">
                <div className="panel-heading">
                  <h2>Audit results</h2>
                  <Status plan={plan} />
                </div>
                <Findings plan={plan} />
              </section>
              <section className="card panel">
                <h2>Revision history</h2>
                {event.versions.length === 0 && <p className="muted">No earlier plan versions are saved.</p>}
                {event.versions.map((version, index) => (
                  <div className="version" key={`${version.createdAt}-${index}`}>
                    <span>
                      Version {version.version} · {dateLabel(version.createdAt)}
                    </span>
                    <button className="button outline" onClick={() => restore(version)}>
                      Restore
                    </button>
                  </div>
                ))}
              </section>
            </div>
            {activity.length > 0 ? (
              <div className="voice-followup">
                <AgentPanel
                  activity={activity}
                  busy={busy}
                  cancel={cancel}
                  plan={plan}
                  expenses={event.expenses}
                  onNavigateTab={setTab}
                  onHighlight={triggerHighlight}
                />
              </div>
            ) : (
              <AgentCheckStrip
                plan={plan}
                expenses={event.expenses}
                onNavigateTab={setTab}
                onHighlight={triggerHighlight}
                title="Audit & guardrail checks"
              />
            )}
            <div className="voice-followup">
              <PlanEvidence plan={plan} />
            </div>
          </>
        )}
        {tab === "Vendors" && (
          <section className="card panel">
            <h2>Vendor requirements</h2>
            <p className="muted">Planning estimates. Confirm availability and pricing directly with suppliers.</p>
            {!plan.checklist.vendors.length && <p className="muted">No vendor requirements were listed.</p>}
            <div className="vendor-grid">
              {plan.checklist.vendors.map(vendor => (
                <article key={vendor.id}>
                  <h3>{vendor.name}</h3>
                  <p>
                    <strong>Estimated quantity</strong> {vendor.quantity}
                  </p>
                  <p>{vendor.requirements}</p>
                  <strong>Questions to ask</strong>
                  <ul className="bullets">
                    {vendor.questions.map((question, index) => (
                      <li key={index}>{question}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
            {plan.checklist.dietaryActions.length > 0 && (
              <>
                <h3>Dietary arrangements</h3>
                <ul className="bullets">
                  {plan.checklist.dietaryActions.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              </>
            )}
            {plan.checklist.accessibilityActions.length > 0 && (
              <>
                <h3>Accessibility arrangements</h3>
                <ul className="bullets">
                  {plan.checklist.accessibilityActions.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
        {tab === "What If?" && (
          <div className="planner-layout">
            <section className="card panel">
              <div className="panel-heading">
                <h2>{proposal ? "Review proposed changes" : "What If?"}</h2>
                {proposal && <Status plan={proposal} />}
              </div>
              {proposal ? (
                <>
                  <PlanDiff before={plan} after={proposal} />
                  <div className="actions">
                    <button
                      className="button primary"
                      onClick={() => {
                        update(replacePlan(event, proposal));
                        setProposal(undefined);
                        setTab("Overview");
                        setFeedback("Your updated plan is saved.");
                      }}
                    >
                      <CircleCheck size={17} /> Accept Changes
                    </button>
                    <button className="button outline" onClick={() => setProposal(undefined)}>
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <form onSubmit={submitScenario}>
                  <p className="muted">Try a new scenario and review the proposed plan before applying it.</p>
                  {locked.length > 0 && (
                    <p className="notice">{locked.length} completed or locked commitments will carry over.</p>
                  )}
                  <fieldset disabled={busy} className="fields">
                    <label>
                      Guest count
                      <input name="guests" type="number" min={1} max={100000} placeholder={String(requirements.guests)} />
                    </label>
                    <label>
                      Total budget ({requirements.currency})
                      <input name="budget" inputMode="decimal" placeholder={String(requirements.budget / 100)} />
                    </label>
                    <label>
                      Event date
                      <input type="date" name="date" min={localDate()} />
                    </label>
                    <label>
                      Venue setting
                      <select name="setting">
                        <option value="">Keep current setting</option>
                        <option value="any">Any setting</option>
                        <option value="indoor">Indoor</option>
                        <option value="outdoor">Outdoor</option>
                      </select>
                    </label>
                    <label className="full">
                      Priorities
                      <input
                        name="priorities"
                        maxLength={600}
                        placeholder={requirements.priorities || "e.g. Prioritize catering"}
                      />
                    </label>
                    <label className="full">
                      What should change?
                      <textarea
                        name="request"
                        maxLength={1000}
                        placeholder="e.g. Add vegetarian catering without increasing the budget."
                        rows={3}
                      />
                    </label>
                    <div className="full">
                      <button className="button primary">
                        <FlaskConical size={17} /> {busy ? "Exploring scenario…" : "Generate proposal"}
                      </button>
                    </div>
                  </fieldset>
                </form>
              )}
            </section>
            <AgentPanel
              activity={activity}
              busy={busy}
              cancel={cancel}
              plan={plan}
              expenses={event.expenses}
              onNavigateTab={setTab}
              onHighlight={triggerHighlight}
            />
          </div>
        )}
      </div>
      <Report event={event} />
    </>
  );
}
