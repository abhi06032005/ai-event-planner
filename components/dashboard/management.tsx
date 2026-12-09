"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, LockKeyhole, Pencil, Plus, Trash2 } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AgentCheckStrip, type DashboardTab } from "@/components/agents/activity";
import { ChecklistItem, Expense, ScheduleItem, priority, type Plan } from "@/lib/schemas/plan";
import type { LocalEvent } from "@/lib/storage/events";
import { localDate, money, toMinor } from "@/lib/utils/format";

const colors = ["#14745f", "#56a38d", "#dfad72", "#816eac", "#2f516a", "#b76651", "#81ad60", "#c46891"];
const get = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
const uid = () => crypto.randomUUID();
type Update = (event: LocalEvent) => void;

function truncateLabel(value: string, max = 10) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function formatCompactAxis(minorUnits: number) {
  const major = minorUnits / 100;
  if (major >= 1_000_000) return `${(major / 1_000_000).toFixed(1)}M`;
  if (major >= 1_000) return `${Math.round(major / 100) / 10}k`;
  return String(Math.round(major));
}

export function BudgetManager({
  event,
  update,
  onNavigateTab,
  onHighlight,
}: {
  event: LocalEvent;
  update: Update;
  onNavigateTab?: (tab: DashboardTab) => void;
  onHighlight?: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const detailsRefs = useRef(new Map<string, HTMLDetailsElement>());

  const { expenses, plan } = event;
  const currency = plan.requirements.currency;
  const categories = plan.budget.categories;
  const actual = expenses.reduce((sum, item) => sum + item.amount, 0);
  const plannedTotal = categories.reduce((sum, item) => sum + item.total, 0);
  const reserve = categories.reduce((sum, item) => sum + (item.contingency ? item.total : 0), 0);
  const draft = expenses.find(item => item.id === editing);
  const hasChartData = categories.some(category => category.total > 0);

  const categoryRows = categories.map((category, index) => {
    const spent = expenses
      .filter(item => item.categoryId === category.id)
      .reduce((sum, item) => sum + item.amount, 0);
    const pct = category.total > 0 ? Math.round((spent / category.total) * 100) : spent > 0 ? 100 : 0;
    return {
      id: category.id,
      name: category.name,
      shortName: truncateLabel(category.name, categories.length > 3 ? 7 : 10),
      planned: category.total,
      actual: spent,
      pct,
      over: spent > category.total,
      contingency: category.contingency,
      color: colors[index % colors.length],
    };
  });

  const selectedRow = categoryRows.find(row => row.id === selectedCatId) ?? null;
  const selectedShare = selectedRow && plannedTotal > 0 ? Math.round((selectedRow.planned / plannedTotal) * 100) : 0;
  const unassignedSpend = expenses
    .filter(item => !item.categoryId || !categories.some(cat => cat.id === item.categoryId))
    .reduce((sum, item) => sum + item.amount, 0);

  function focusCategory(id: string | undefined) {
    if (!id) return;
    setSelectedCatId(prev => (prev === id ? null : id));
    const el = detailsRefs.current.get(id);
    if (el) {
      el.open = true;
    }
  }

  function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const data = new FormData(form.currentTarget);
    const result = Expense.safeParse({
      id: draft?.id ?? uid(),
      name: get(data, "name"),
      categoryId: get(data, "category") || null,
      amount: toMinor(get(data, "amount")),
      date: get(data, "date"),
    });
    if (!result.success) {
      setError("Enter an expense name, date and a positive amount with up to two decimal places.");
      return;
    }
    if (!draft && expenses.length >= 250) {
      setError("This event can store up to 250 expenses.");
      return;
    }
    update({
      ...event,
      expenses: draft ? expenses.map(item => (item.id === draft.id ? result.data : item)) : [...expenses, result.data],
    });
    setError("");
    setEditing(null);
  }

  return (
    <>
      <AgentCheckStrip
        plan={plan}
        expenses={expenses}
        onNavigateTab={onNavigateTab}
        onHighlight={onHighlight}
        focusIds={["budget-balance", "locked-protection", "audit-status"]}
        title="Budget verification checks"
      />

      <div className="dashboard-grid">
        <section className="card panel">
          <div className="panel-heading">
            <div>
              <h2>Budget allocation</h2>
              <p className="muted" style={{ margin: "4px 0 0" }}>
                Planning estimates vs. recorded spending
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedRow && (
                <button
                  type="button"
                  onClick={() => setSelectedCatId(null)}
                  className="rounded-full border border-[#564974] bg-[#28203c] px-2.5 py-1 text-[11px] font-semibold text-[#e3d4ff]"
                >
                  Clear focus: {selectedRow.name}
                </button>
              )}
              <span className="rounded-full border border-[#443c5b] bg-[#211c30] px-2.5 py-1 text-[11px] font-semibold text-[#d3c7ea]">
                {categories.length} {categories.length === 1 ? "category" : "categories"} ·{" "}
                {plan.requirements.budget > 0 ? Math.round((actual / plan.requirements.budget) * 100) : 0}% spent
              </span>
            </div>
          </div>

          {hasChartData ? (
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Animated Allocation Donut PieChart */}
              <div className="min-w-0 rounded-xl border border-[#342e47] bg-[#161321]/85 p-3">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#e1d6f6]">Allocation split</span>
                  <span className="text-[11px] text-[#a79cc0]">Tap slice to inspect</span>
                </div>
                <div className="chart relative" style={{ minHeight: 220 }}>
                  <ResponsiveContainer width="100%" height={220} minWidth={0} initialDimension={{ width: 280, height: 220 }}>
                    <PieChart>
                      <Pie
                        data={categories}
                        dataKey="total"
                        nameKey="name"
                        innerRadius={56}
                        outerRadius={86}
                        paddingAngle={3}
                        isAnimationActive={true}
                        animationDuration={550}
                        animationEasing="ease-out"
                        onClick={(_, index) => focusCategory(categories[index]?.id)}
                      >
                        {categories.map((category, index) => {
                          const isSelected = selectedCatId === category.id;
                          return (
                            <Cell
                              key={category.id}
                              fill={colors[index % colors.length]}
                              stroke={isSelected ? "#f5f3ff" : "#161321"}
                              strokeWidth={isSelected ? 2.5 : 1.5}
                              fillOpacity={selectedCatId && !isSelected ? 0.48 : 1}
                              style={{ cursor: "pointer", transition: "fill-opacity 220ms ease" }}
                            />
                          );
                        })}
                      </Pie>
                      <Tooltip isAnimationActive={false} formatter={value => money(Number(value ?? 0), currency)} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div
                    className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center"
                    aria-hidden="true"
                  >
                    <span className="max-w-[100px] truncate text-[11px] font-semibold text-[#c5b9df]">
                      {selectedRow ? selectedRow.name : "Planned mix"}
                    </span>
                    <strong className="text-sm font-bold text-[#f5f3ff]">
                      {selectedRow ? `${selectedShare}% share` : `${categories.length} split`}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Animated Planned vs. Actual BarChart */}
              <div className="min-w-0 rounded-xl border border-[#342e47] bg-[#161321]/85 p-3">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#e1d6f6]">Planned vs. actual</span>
                  <div className="flex items-center gap-2.5 text-[11px] text-[#bfb4d6]">
                    <span className="inline-flex items-center gap-1">
                      <i className="inline-block h-2 w-2 rounded-sm bg-[#9f7aea]" /> Planned
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <i className="inline-block h-2 w-2 rounded-sm bg-[#c7fa58]" /> Actual
                    </span>
                  </div>
                </div>
                <div className="chart" style={{ minHeight: 220 }}>
                  <ResponsiveContainer width="100%" height={220} minWidth={0} initialDimension={{ width: 280, height: 220 }}>
                    <BarChart data={categoryRows} margin={{ top: 10, right: 6, left: 0, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#2d283f" vertical={false} />
                      <XAxis
                        dataKey="shortName"
                        tick={{ fill: "#b8add0", fontSize: 10 }}
                        axisLine={{ stroke: "#38324b" }}
                        tickLine={false}
                        padding={{ left: 6, right: 6 }}
                        interval={categoryRows.length > 5 ? "preserveStartEnd" : 0}
                      />
                      <YAxis
                        width={42}
                        tick={{ fill: "#b8add0", fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={formatCompactAxis}
                      />
                      <Tooltip
                        isAnimationActive={false}
                        cursor={{ fill: "rgba(208, 171, 255, 0.08)" }}
                        formatter={(value, name) => [money(Number(value ?? 0), currency), String(name ?? "")]}
                        labelFormatter={(_, payload) => String(payload?.[0]?.payload?.name ?? "")}
                      />
                      <Bar
                        dataKey="planned"
                        name="Planned"
                        fill="#9f7aea"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={34}
                        isAnimationActive={true}
                        animationDuration={550}
                        animationEasing="ease-out"
                        onClick={(_, index) => focusCategory(categoryRows[index]?.id)}
                        style={{ cursor: "pointer" }}
                      >
                        {categoryRows.map(row => (
                          <Cell
                            key={row.id}
                            fill="#9f7aea"
                            fillOpacity={selectedCatId && selectedCatId !== row.id ? 0.45 : 1}
                          />
                        ))}
                      </Bar>
                      <Bar
                        dataKey="actual"
                        name="Actual"
                        fill="#c7fa58"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={34}
                        isAnimationActive={true}
                        animationDuration={550}
                        animationEasing="ease-out"
                        onClick={(_, index) => focusCategory(categoryRows[index]?.id)}
                        style={{ cursor: "pointer" }}
                      >
                        {categoryRows.map(row => (
                          <Cell
                            key={row.id}
                            fill={row.over ? "#ffab9d" : "#c7fa58"}
                            fillOpacity={selectedCatId && selectedCatId !== row.id ? 0.45 : 1}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          ) : (
            <p className="muted">There are no budget allocations to chart.</p>
          )}

          {/* Category Utilization Bars */}
          {categoryRows.length > 0 && (
            <div className="mt-4 rounded-xl border border-[#342e47] bg-[#161321]/75 p-3" aria-label="Category utilization">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#e1d6f6]">Category utilization</span>
                {unassignedSpend > 0 && (
                  <span className="rounded-full border border-[#8a6a30] bg-[#332615] px-2 py-0.5 text-[11px] font-medium text-[#ffe0a2]">
                    Unassigned spend: {money(unassignedSpend, currency)}
                  </span>
                )}
              </div>
              <div className="space-y-2.5">
                {categoryRows.map(row => {
                  const isSelected = selectedCatId === row.id;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => focusCategory(row.id)}
                      className="block w-full rounded-lg border px-2.5 py-2 text-left transition-colors"
                      style={{
                        borderColor: isSelected ? "#c7fa58" : "#2e2840",
                        background: isSelected ? "rgba(44, 52, 34, 0.45)" : "rgba(27, 23, 39, 0.7)",
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="inline-flex min-w-0 items-center gap-2 font-semibold text-[#f5f3ff]">
                          <span className="legend-dot" style={{ background: row.color }} />
                          <span className="truncate">{row.name}</span>
                          {row.contingency && (
                            <span className="rounded bg-[#2b243f] px-1.5 py-0.5 text-[10px] font-medium text-[#cbb6ef]">
                              Reserve
                            </span>
                          )}
                        </span>
                        <span className="inline-flex items-center gap-2 text-[11px]">
                          <span className={row.over ? "font-semibold text-[#ffab9d]" : "text-[#c4b8da]"}>
                            Actual {money(row.actual, currency)} of {money(row.planned, currency)}
                          </span>
                          <span
                            className="rounded-full px-2 py-0.5 font-bold"
                            style={{
                              background: row.over
                                ? "rgba(255, 171, 157, 0.16)"
                                : row.pct >= 80
                                  ? "rgba(223, 173, 114, 0.16)"
                                  : "rgba(199, 250, 88, 0.14)",
                              color: row.over ? "#ffab9d" : row.pct >= 80 ? "#ffe0a2" : "#d8ff9b",
                            }}
                          >
                            {row.pct}%
                          </span>
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#2a243b]">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, row.pct)}%`,
                            background: row.over ? "#ffab9d" : row.color,
                            transition: "width 520ms cubic-bezier(0.22, 1, 0.36, 1)",
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <dl className="metric-list mt-3">
            <div>
              <dt>Actual spending</dt>
              <dd>{money(actual, currency)}</dd>
            </div>
            <div>
              <dt>Remaining budget</dt>
              <dd data-highlight-id="budget-remaining" className={actual > plan.requirements.budget ? "danger" : ""}>
                {money(plan.requirements.budget - actual, currency)}
              </dd>
            </div>
            <div>
              <dt>Contingency reserve</dt>
              <dd>{money(reserve, currency)}</dd>
            </div>
          </dl>

          {categories.map((category, index) => {
            const spent = expenses
              .filter(item => item.categoryId === category.id)
              .reduce((sum, item) => sum + item.amount, 0);
            const isSelected = selectedCatId === category.id;
            return (
              <details
                ref={el => {
                  if (el) detailsRefs.current.set(category.id, el);
                  else detailsRefs.current.delete(category.id);
                }}
                className="line-details"
                key={category.id}
                data-highlight-id={`budget-cat-${category.id}`}
                style={
                  isSelected
                    ? {
                        borderRadius: 10,
                        paddingInline: 10,
                        background: "rgba(199, 250, 88, 0.06)",
                        borderColor: "#6c8738",
                      }
                    : undefined
                }
              >
                <summary>
                  <span className="legend-dot" style={{ background: colors[index % colors.length] }} /> {category.name}{" "}
                  <span>{money(category.total, currency)}</span>
                </summary>
                <p className={spent > category.total ? "danger" : "muted"}>
                  Actual {money(spent, currency)}
                  {spent > category.total && " · Over allocation"}
                </p>
                <ul>
                  {category.items.map(item => (
                    <li key={item.id}>
                      {item.name} <span>{money(item.cost, currency)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </section>

        <section className="card panel">
          <div className="panel-heading">
            <div>
              <h2>Actual expenses</h2>
              <p className="muted" style={{ margin: "3px 0 0" }}>
                {expenses.length} recorded {expenses.length === 1 ? "entry" : "entries"}
              </p>
            </div>
            <button
              className="button outline"
              onClick={() => {
                setError("");
                setEditing("new");
              }}
            >
              <Plus size={15} /> Add expense
            </button>
          </div>
          {editing !== null && (
            <form className="editor" key={editing} onSubmit={submit}>
              {error && (
                <p className="notice error" role="alert">
                  {error}
                </p>
              )}
              <div className="fields">
                <label>
                  Expense name
                  <input name="name" required maxLength={160} defaultValue={draft?.name} />
                </label>
                <label>
                  Amount
                  <input name="amount" required inputMode="decimal" defaultValue={draft ? draft.amount / 100 : ""} />
                </label>
                <label>
                  Category
                  <select name="category" defaultValue={draft?.categoryId ?? ""}>
                    <option value="">Unassigned</option>
                    {draft?.categoryId && !categories.some(category => category.id === draft.categoryId) && (
                      <option value={draft.categoryId}>Previous allocation</option>
                    )}
                    {categories.map(category => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Expense date
                  <input type="date" name="date" required defaultValue={draft?.date ?? localDate()} />
                </label>
              </div>
              <div className="actions">
                <button className="button primary">Save expense</button>
                <button type="button" className="button outline" onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </div>
            </form>
          )}
          {expenses.length === 0 && <p className="muted">No expenses recorded.</p>}
          <ul className="rows">
            {expenses.map(item => (
              <li key={item.id} data-highlight-id={`expense-${item.id}`}>
                <div>
                  <strong>{item.name}</strong>
                  <small>
                    {item.date} ·{" "}
                    {categories.find(category => category.id === item.categoryId)?.name ??
                      (item.categoryId ? "Previous allocation" : "Unassigned")}
                  </small>
                </div>
                <strong>{money(item.amount, currency)}</strong>
                <button
                  className="icon-button"
                  aria-label={`Edit ${item.name}`}
                  onClick={() => {
                    setError("");
                    setEditing(item.id);
                  }}
                >
                  <Pencil size={16} />
                </button>
                <button
                  className="icon-button"
                  aria-label={`Delete ${item.name}`}
                  onClick={() => {
                    if (window.confirm(`Delete expense “${item.name}”?`))
                      update({ ...event, expenses: expenses.filter(expense => expense.id !== item.id) });
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

export function TimelineManager({
  plan,
  update,
  mode,
  onNavigateTab,
  onHighlight,
}: {
  plan: Plan;
  update: (plan: Plan) => void;
  mode: "schedule" | "checklist";
  onNavigateTab?: (tab: DashboardTab) => void;
  onHighlight?: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [phaseFilter, setPhaseFilter] = useState<"all" | "setup" | "event" | "cleanup">("all");
  const [error, setError] = useState("");
  const isSchedule = mode === "schedule";
  const rows = isSchedule ? plan.schedule.items : plan.checklist.items;
  const draft = rows.find(item => item.id === editing);
  const scheduleItem = draft && "start" in draft ? draft : undefined;
  const task = draft && "deadline" in draft ? draft : undefined;
  const relevant = plan.validationIssues.filter(issue => issue.section === mode);
  const today = localDate();

  const phaseCounts = isSchedule
    ? {
        setup: plan.schedule.items.filter(item => item.phase === "setup").length,
        event: plan.schedule.items.filter(item => item.phase === "event").length,
        cleanup: plan.schedule.items.filter(item => item.phase === "cleanup").length,
      }
    : { setup: 0, event: 0, cleanup: 0 };

  const checklistCompleted = !isSchedule ? plan.checklist.items.filter(item => item.completed).length : 0;
  const checklistProgress =
    !isSchedule && plan.checklist.items.length > 0
      ? Math.round((checklistCompleted / plan.checklist.items.length) * 100)
      : 0;

  function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const data = new FormData(form.currentTarget);
    const shared = {
      id: draft?.id ?? uid(),
      title: get(data, "title"),
      dependencies: data.getAll("dependencies"),
      locked: data.has("locked"),
    };
    if (isSchedule) {
      const result = ScheduleItem.safeParse({
        ...shared,
        start: get(data, "start"),
        end: get(data, "end"),
        phase: get(data, "phase"),
        resource: get(data, "resource"),
        capacity: get(data, "capacity") ? Number(get(data, "capacity")) : null,
        exclusive: data.has("exclusive"),
        notes: get(data, "notes"),
      });
      if (!result.success || (!draft && rows.length >= 28)) {
        setError("Check the activity fields and the limit of 28 activities.");
        return;
      }
      const item = result.data;
      update({
        ...plan,
        schedule: {
          items: draft ? plan.schedule.items.map(row => (row.id === item.id ? item : row)) : [...plan.schedule.items, item],
        },
      });
    } else {
      const result = ChecklistItem.safeParse({
        ...shared,
        deadline: get(data, "deadline"),
        category: get(data, "category"),
        priority: get(data, "priority"),
        activityId: get(data, "activity") || null,
        completed: task?.completed ?? false,
      });
      if (!result.success || (!draft && rows.length >= 45)) {
        setError("Check the task fields and the limit of 45 tasks.");
        return;
      }
      const item = result.data;
      update({
        ...plan,
        checklist: {
          ...plan.checklist,
          items: draft
            ? plan.checklist.items.map(row => (row.id === item.id ? item : row))
            : [...plan.checklist.items, item],
        },
      });
    }
    setError("");
    setEditing(null);
  }

  function remove(id: string, name: string) {
    if (!window.confirm(`Delete “${name}”?`)) return;
    const clean = <T extends { id: string; dependencies: string[] }>(items: T[]) =>
      items
        .filter(item => item.id !== id)
        .map(item => ({ ...item, dependencies: item.dependencies.filter(dep => dep !== id) }));
    if (isSchedule)
      update({
        ...plan,
        schedule: { items: clean(plan.schedule.items) },
        checklist: {
          ...plan.checklist,
          items: plan.checklist.items.map(item => (item.activityId === id ? { ...item, activityId: null } : item)),
        },
      });
    else update({ ...plan, checklist: { ...plan.checklist, items: clean(plan.checklist.items) } });
  }

  const visible = [...rows]
    .filter(item => {
      if ("start" in item) {
        return phaseFilter === "all" || item.phase === phaseFilter;
      }
      return (
        filter === "all" ||
        (filter === "pending" && !item.completed) ||
        (filter === "completed" && item.completed) ||
        (filter === "overdue" && !item.completed && item.deadline.slice(0, 10) < today) ||
        (filter === "high" && item.priority === "high")
      );
    })
    .sort((a, b) => ("start" in a ? a.start : a.deadline).localeCompare("start" in b ? b.start : b.deadline));

  return (
    <>
      <AgentCheckStrip
        plan={plan}
        onNavigateTab={onNavigateTab}
        onHighlight={onHighlight}
        focusIds={
          isSchedule
            ? ["room-exclusivity", "locked-protection", "pre-event-deadlines", "audit-status"]
            : ["pre-event-deadlines", "locked-protection", "audit-status"]
        }
        title={isSchedule ? "Schedule verification checks" : "Checklist readiness checks"}
      />

      <section className="card panel">
        <div className="panel-heading">
          <h2>{isSchedule ? "Day-of schedule" : "Preparation checklist"}</h2>
          <button
            className="button outline"
            onClick={() => {
              setError("");
              setEditing("new");
            }}
          >
            <Plus size={16} /> {isSchedule ? "Add activity" : "Add task"}
          </button>
        </div>

        {relevant.length > 0 && (
          <ul className="notice error">
            {relevant.map((issue, index) => (
              <li key={index}>{issue.explanation}</li>
            ))}
          </ul>
        )}

        {isSchedule ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#352f49] bg-[#161321]/80 p-2.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter schedule by phase">
              <button
                type="button"
                aria-pressed={phaseFilter === "all"}
                onClick={() => setPhaseFilter("all")}
                className="rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors"
                style={{
                  borderColor: phaseFilter === "all" ? "#c7fa58" : "#443a5c",
                  background: phaseFilter === "all" ? "rgba(199, 250, 88, 0.14)" : "#211c31",
                  color: phaseFilter === "all" ? "#e1ffa4" : "#cfc3e6",
                }}
              >
                All slots ({rows.length})
              </button>
              {(
                [
                  ["setup", "Setup", "#b596f2", phaseCounts.setup],
                  ["event", "Main event", "#c7fa58", phaseCounts.event],
                  ["cleanup", "Cleanup", "#56a38d", phaseCounts.cleanup],
                ] as const
              ).map(([key, label, dotColor, count], idx) => (
                <span key={key} className="inline-flex items-center gap-1.5">
                  {idx > 0 && <ArrowRight size={12} className="text-[#7c7098]" aria-hidden="true" />}
                  <button
                    type="button"
                    aria-pressed={phaseFilter === key}
                    onClick={() => setPhaseFilter(key)}
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors"
                    style={{
                      borderColor: phaseFilter === key ? dotColor : "#443a5c",
                      background: phaseFilter === key ? "rgba(49, 39, 71, 0.9)" : "#211c31",
                      color: "#e6dcf7",
                    }}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: dotColor }} />
                    {label} ({count})
                  </button>
                </span>
              ))}
            </div>
            <span className="text-[11px] text-[#b4a7ce]">
              {plan.schedule.items.filter(item => item.exclusive).length} exclusive slots
            </span>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <label className="filter" style={{ marginTop: 0 }}>
              Filter tasks
              <select value={filter} onChange={e => setFilter(e.target.value)}>
                <option value="all">All tasks</option>
                <option value="pending">Pending</option>
                <option value="completed">Completed</option>
                <option value="overdue">Overdue</option>
                <option value="high">High priority</option>
              </select>
            </label>
            <div className="min-w-[180px] flex-1 rounded-xl border border-[#352f49] bg-[#161321]/80 px-3 py-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#dfd4f4]">
                  <CheckCircle2 size={13} className="text-[#c7fa58]" /> Readiness
                </span>
                <span className="text-[11px] font-semibold text-[#c7fa58]">
                  {checklistProgress}% complete ({checklistCompleted} of {plan.checklist.items.length} done)
                </span>
              </div>
              <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#2a243b]">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${checklistProgress}%`,
                    background: checklistProgress === 100 ? "#c7fa58" : "#a575f9",
                    transition: "width 500ms cubic-bezier(0.22, 1, 0.36, 1)",
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {editing !== null && (
          <form className="editor" key={editing} onSubmit={submit}>
            {error && (
              <p className="notice error" role="alert">
                {error}
              </p>
            )}
            <div className="fields">
              <label className="full">
                Title
                <input name="title" maxLength={160} required defaultValue={draft?.title} />
              </label>
              {isSchedule ? (
                <>
                  <label>
                    Starts
                    <input
                      name="start"
                      type="datetime-local"
                      required
                      defaultValue={scheduleItem?.start ?? `${plan.requirements.date}T09:00`}
                    />
                  </label>
                  <label>
                    Ends
                    <input
                      name="end"
                      type="datetime-local"
                      required
                      defaultValue={scheduleItem?.end ?? `${plan.requirements.date}T10:00`}
                    />
                  </label>
                  <label>
                    Phase
                    <select name="phase" defaultValue={scheduleItem?.phase ?? "event"}>
                      <option value="setup">Setup</option>
                      <option value="event">Main event</option>
                      <option value="cleanup">Cleanup</option>
                    </select>
                  </label>
                  <label>
                    Shared resource
                    <input
                      name="resource"
                      maxLength={160}
                      defaultValue={scheduleItem?.resource ?? "Main venue"}
                      required
                    />
                  </label>
                  <label>
                    Capacity
                    <input name="capacity" type="number" min={1} max={100000} defaultValue={scheduleItem?.capacity ?? ""} />
                  </label>
                  <label className="check">
                    <input type="checkbox" name="exclusive" defaultChecked={scheduleItem?.exclusive ?? true} /> Exclusive use
                  </label>
                  <label className="full">
                    Notes
                    <textarea name="notes" maxLength={800} defaultValue={scheduleItem?.notes} />
                  </label>
                </>
              ) : (
                <>
                  <label>
                    Deadline
                    <input
                      name="deadline"
                      type="datetime-local"
                      required
                      defaultValue={task?.deadline ?? `${plan.requirements.date}T08:00`}
                    />
                  </label>
                  <label>
                    Category
                    <input name="category" required maxLength={160} defaultValue={task?.category} />
                  </label>
                  <label>
                    Priority
                    <select name="priority" defaultValue={task?.priority ?? "medium"}>
                      {priority.options.map(option => (
                        <option key={option}>{option}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Related activity
                    <select name="activity" defaultValue={task?.activityId ?? ""}>
                      <option value="">None</option>
                      {plan.schedule.items.map(item => (
                        <option value={item.id} key={item.id}>
                          {item.title}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <label>
                Prerequisites
                <select name="dependencies" multiple defaultValue={draft?.dependencies}>
                  {rows
                    .filter(item => item.id !== draft?.id)
                    .map(item => (
                      <option value={item.id} key={item.id}>
                        {item.title}
                      </option>
                    ))}
                </select>
              </label>
              <label className="check">
                <input type="checkbox" name="locked" defaultChecked={draft?.locked} /> Lock for AI replanning
              </label>
            </div>
            <div className="actions">
              <button className="button primary">{isSchedule ? "Save activity" : "Save task"}</button>
              <button type="button" className="button outline" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {visible.length === 0 && <p className="muted">No {isSchedule ? "activities" : "tasks"} to display.</p>}
        <ol className="rows timeline">
          {visible.map(item => (
            <li key={item.id} data-highlight-id={isSchedule ? `schedule-item-${item.id}` : `task-item-${item.id}`}>
              {"start" in item ? (
                <div className="time-block">
                  <strong>
                    {item.start.slice(11)}–{item.end.slice(11)}
                  </strong>
                  <small>{Math.round((Date.parse(item.end + "Z") - Date.parse(item.start + "Z")) / 60000)} min</small>
                </div>
              ) : (
                <input
                  type="checkbox"
                  aria-label={`Complete ${item.title}`}
                  checked={item.completed}
                  onChange={e =>
                    update({
                      ...plan,
                      checklist: {
                        ...plan.checklist,
                        items: plan.checklist.items.map(row =>
                          row.id === item.id ? { ...row, completed: e.target.checked } : row,
                        ),
                      },
                    })
                  }
                />
              )}
              <div>
                <strong>
                  {item.title} {item.locked && <LockKeyhole className="inline-icon" size={13} />}
                </strong>
                <small>
                  {"start" in item
                    ? `${item.phase} · ${item.resource}`
                    : `${item.category} · ${item.priority} priority · due ${item.deadline.replace("T", " ")}`}
                </small>
                {item.dependencies.length > 0 && (
                  <small>
                    After {item.dependencies.map(id => rows.find(row => row.id === id)?.title ?? id).join(", ")}
                  </small>
                )}
                {"notes" in item && item.notes && <small>{item.notes}</small>}
              </div>
              <button
                className="icon-button"
                aria-label={`Edit ${item.title}`}
                onClick={() => {
                  setError("");
                  setEditing(item.id);
                }}
              >
                <Pencil size={16} />
              </button>
              <button
                className="icon-button"
                aria-label={`Delete ${item.title}`}
                onClick={() => remove(item.id, item.title)}
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
