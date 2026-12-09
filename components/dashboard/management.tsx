"use client";

import { useState, type FormEvent } from "react";
import { LockKeyhole, Pencil, Plus, Trash2 } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { ChecklistItem, Expense, ScheduleItem, priority, type Plan } from "@/lib/schemas/plan";
import type { LocalEvent } from "@/lib/storage/events";
import { localDate, money, toMinor } from "@/lib/utils/format";

const colors = ["#14745f", "#56a38d", "#dfad72", "#816eac", "#2f516a", "#b76651", "#81ad60", "#c46891"];
const get = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
const uid = () => crypto.randomUUID();
type Update = (event: LocalEvent) => void;

export function BudgetManager({event, update}: {event: LocalEvent; update: Update}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const {expenses, plan} = event;
  const currency = plan.requirements.currency;
  const categories = plan.budget.categories;
  const actual = expenses.reduce((sum, item) => sum + item.amount, 0);
  const reserve = categories.reduce((sum, item) => sum + (item.contingency ? item.total : 0), 0);
  const draft = expenses.find(item => item.id === editing);
  function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const data = new FormData(form.currentTarget);
    const result = Expense.safeParse({id: draft?.id ?? uid(), name: get(data, "name"), categoryId: get(data, "category") || null,
      amount: toMinor(get(data, "amount")), date: get(data, "date")});
    if (!result.success) {setError("Enter an expense name, date and a positive amount with up to two decimal places."); return;}
    if (!draft && expenses.length >= 250) {setError("This event can store up to 250 expenses."); return;}
    update({...event, expenses: draft ? expenses.map(item => item.id === draft.id ? result.data : item) : [...expenses, result.data]});
    setError(""); setEditing(null);
  }
  return <div className="dashboard-grid">
    <section className="card panel"><h2>Budget allocation</h2><p className="muted">Planning estimates</p>
      {categories.some(category => category.total > 0) ? <div className="chart"><ResponsiveContainer width="100%" height={220} minWidth={0}>
        <PieChart><Pie data={categories} dataKey="total" nameKey="name" innerRadius={58} outerRadius={90} paddingAngle={2} isAnimationActive={false}>
          {categories.map((category, index) => <Cell key={category.id} fill={colors[index % colors.length]}/>)}
        </Pie><Tooltip formatter={value => money(Number(value), currency)}/></PieChart>
      </ResponsiveContainer></div> : <p className="muted">There are no budget allocations to chart.</p>}
      <dl className="metric-list"><div><dt>Actual spending</dt><dd>{money(actual, currency)}</dd></div><div><dt>Remaining budget</dt><dd data-highlight-id="budget-remaining" className={actual > plan.requirements.budget ? "danger" : ""}>{money(plan.requirements.budget - actual, currency)}</dd></div><div><dt>Contingency reserve</dt><dd>{money(reserve, currency)}</dd></div></dl>
      {categories.map((category, index) => {
        const spent = expenses.filter(item => item.categoryId === category.id).reduce((sum, item) => sum + item.amount, 0);
        return <details className="line-details" key={category.id} data-highlight-id={`budget-cat-${category.id}`}><summary><span className="legend-dot" style={{background: colors[index % colors.length]}}/> {category.name} <span>{money(category.total, currency)}</span></summary>
          <p className={spent > category.total ? "danger" : "muted"}>Actual {money(spent, currency)}{spent > category.total && " · Over allocation"}</p>
          <ul>{category.items.map(item => <li key={item.id}>{item.name} <span>{money(item.cost, currency)}</span></li>)}</ul>
        </details>;
      })}
    </section>
    <section className="card panel"><div className="panel-heading"><h2>Actual expenses</h2><button className="button outline" onClick={() => {setError(""); setEditing("new");}}><Plus size={15}/> Add expense</button></div>
      {editing !== null && <form className="editor" key={editing} onSubmit={submit}>
        {error && <p className="notice error" role="alert">{error}</p>}
        <div className="fields">
          <label>Expense name<input name="name" required maxLength={160} defaultValue={draft?.name}/></label>
          <label>Amount<input name="amount" required inputMode="decimal" defaultValue={draft ? draft.amount / 100 : ""}/></label>
          <label>Category<select name="category" defaultValue={draft?.categoryId ?? ""}><option value="">Unassigned</option>{draft?.categoryId && !categories.some(category => category.id === draft.categoryId) && <option value={draft.categoryId}>Previous allocation</option>}{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label>Expense date<input type="date" name="date" required defaultValue={draft?.date ?? localDate()}/></label>
        </div><div className="actions"><button className="button primary">Save expense</button><button type="button" className="button outline" onClick={() => setEditing(null)}>Cancel</button></div>
      </form>}
      {expenses.length === 0 && <p className="muted">No expenses recorded.</p>}
      <ul className="rows">{expenses.map(item => <li key={item.id} data-highlight-id={`expense-${item.id}`}><div><strong>{item.name}</strong><small>{item.date} · {categories.find(category => category.id === item.categoryId)?.name ?? (item.categoryId ? "Previous allocation" : "Unassigned")}</small></div><strong>{money(item.amount, currency)}</strong>
        <button className="icon-button" aria-label={`Edit ${item.name}`} onClick={() => {setError(""); setEditing(item.id);}}><Pencil size={16}/></button>
        <button className="icon-button" aria-label={`Delete ${item.name}`} onClick={() => {if (window.confirm(`Delete expense “${item.name}”?`)) update({...event, expenses: expenses.filter(expense => expense.id !== item.id)});}}><Trash2 size={16}/></button></li>)}</ul>
    </section>
  </div>;
}

export function TimelineManager({plan, update, mode}: {plan: Plan; update: (plan: Plan) => void; mode: "schedule" | "checklist"}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  const isSchedule = mode === "schedule";
  const rows = isSchedule ? plan.schedule.items : plan.checklist.items;
  const draft = rows.find(item => item.id === editing);
  const scheduleItem = draft && "start" in draft ? draft : undefined;
  const task = draft && "deadline" in draft ? draft : undefined;
  const relevant = plan.validationIssues.filter(issue => issue.section === mode);
  const today = localDate();

  function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const data = new FormData(form.currentTarget);
    const shared = {id: draft?.id ?? uid(), title: get(data, "title"), dependencies: data.getAll("dependencies"), locked: data.has("locked")};
    if (isSchedule) {
      const result = ScheduleItem.safeParse({...shared, start: get(data, "start"), end: get(data, "end"), phase: get(data, "phase"),
        resource: get(data, "resource"), capacity: get(data, "capacity") ? Number(get(data, "capacity")) : null,
        exclusive: data.has("exclusive"), notes: get(data, "notes")});
      if (!result.success || (!draft && rows.length >= 28)) {setError("Check the activity fields and the limit of 28 activities."); return;}
      const item = result.data;
      update({...plan, schedule: {items: draft ? plan.schedule.items.map(row => row.id === item.id ? item : row) : [...plan.schedule.items, item]}});
    } else {
      const result = ChecklistItem.safeParse({...shared, deadline: get(data, "deadline"), category: get(data, "category"),
        priority: get(data, "priority"), activityId: get(data, "activity") || null, completed: task?.completed ?? false});
      if (!result.success || (!draft && rows.length >= 45)) {setError("Check the task fields and the limit of 45 tasks."); return;}
      const item = result.data;
      update({...plan, checklist: {...plan.checklist, items: draft ? plan.checklist.items.map(row => row.id === item.id ? item : row) : [...plan.checklist.items, item]}});
    }
    setError(""); setEditing(null);
  }

  function remove(id: string, name: string) {
    if (!window.confirm(`Delete “${name}”?`)) return;
    const clean = <T extends {id: string; dependencies: string[]}>(items: T[]) =>
      items.filter(item => item.id !== id).map(item => ({...item, dependencies: item.dependencies.filter(dep => dep !== id)}));
    if (isSchedule) update({...plan, schedule: {items: clean(plan.schedule.items)}, checklist: {
      ...plan.checklist, items: plan.checklist.items.map(task => task.activityId === id ? {...task, activityId: null} : task),
    }});
    else update({...plan, checklist: {...plan.checklist, items: clean(plan.checklist.items)}});
  }

  const visible = [...rows].filter(item => "start" in item || filter === "all" ||
    (filter === "pending" && !item.completed) || (filter === "completed" && item.completed) ||
    (filter === "overdue" && !item.completed && item.deadline.slice(0, 10) < today) ||
    (filter === "high" && item.priority === "high")).sort((a, b) => ("start" in a ? a.start : a.deadline).localeCompare("start" in b ? b.start : b.deadline));

  return <section className="card panel">
    <div className="panel-heading"><h2>{isSchedule ? "Day-of schedule" : "Preparation checklist"}</h2><button className="button outline" onClick={() => {setError(""); setEditing("new");}}><Plus size={16}/> {isSchedule ? "Add activity" : "Add task"}</button></div>
    {relevant.length > 0 && <ul className="notice error">{relevant.map((issue, index) => <li key={index}>{issue.explanation}</li>)}</ul>}
    {!isSchedule && <label className="filter">Filter tasks<select value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All tasks</option><option value="pending">Pending</option><option value="completed">Completed</option><option value="overdue">Overdue</option><option value="high">High priority</option></select></label>}
    {editing !== null && <form className="editor" key={editing} onSubmit={submit}>
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="fields">
        <label className="full">Title<input name="title" maxLength={160} required defaultValue={draft?.title}/></label>
        {isSchedule ? <>
          <label>Starts<input name="start" type="datetime-local" required defaultValue={scheduleItem?.start ?? `${plan.requirements.date}T09:00`}/></label>
          <label>Ends<input name="end" type="datetime-local" required defaultValue={scheduleItem?.end ?? `${plan.requirements.date}T10:00`}/></label>
          <label>Phase<select name="phase" defaultValue={scheduleItem?.phase ?? "event"}><option value="setup">Setup</option><option value="event">Main event</option><option value="cleanup">Cleanup</option></select></label>
          <label>Shared resource<input name="resource" maxLength={160} defaultValue={scheduleItem?.resource ?? "Main venue"} required/></label>
          <label>Capacity<input name="capacity" type="number" min={1} max={100000} defaultValue={scheduleItem?.capacity ?? ""}/></label>
          <label className="check"><input type="checkbox" name="exclusive" defaultChecked={scheduleItem?.exclusive ?? true}/> Exclusive use</label>
          <label className="full">Notes<textarea name="notes" maxLength={800} defaultValue={scheduleItem?.notes}/></label>
        </> : <>
          <label>Deadline<input name="deadline" type="datetime-local" required defaultValue={task?.deadline ?? `${plan.requirements.date}T08:00`}/></label>
          <label>Category<input name="category" required maxLength={160} defaultValue={task?.category}/></label>
          <label>Priority<select name="priority" defaultValue={task?.priority ?? "medium"}>{priority.options.map(option => <option key={option}>{option}</option>)}</select></label>
          <label>Related activity<select name="activity" defaultValue={task?.activityId ?? ""}><option value="">None</option>{plan.schedule.items.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
        </>}
        <label>Prerequisites<select name="dependencies" multiple defaultValue={draft?.dependencies}>{rows.filter(item => item.id !== draft?.id).map(item => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
        <label className="check"><input type="checkbox" name="locked" defaultChecked={draft?.locked}/> Lock for AI replanning</label>
      </div><div className="actions"><button className="button primary">{isSchedule ? "Save activity" : "Save task"}</button><button type="button" className="button outline" onClick={() => setEditing(null)}>Cancel</button></div>
    </form>}
    {visible.length === 0 && <p className="muted">No {isSchedule ? "activities" : "tasks"} to display.</p>}
    <ol className="rows timeline">{visible.map(item => <li key={item.id} data-highlight-id={isSchedule ? `schedule-item-${item.id}` : `task-item-${item.id}`}>
      {"start" in item ? <div className="time-block"><strong>{item.start.slice(11)}–{item.end.slice(11)}</strong><small>{Math.round((Date.parse(item.end + "Z") - Date.parse(item.start + "Z")) / 60000)} min</small></div> :
        <input type="checkbox" aria-label={`Complete ${item.title}`} checked={item.completed} onChange={e => update({...plan, checklist: {...plan.checklist, items: plan.checklist.items.map(row => row.id === item.id ? {...row, completed: e.target.checked} : row)}})}/>}
      <div><strong>{item.title} {item.locked && <LockKeyhole className="inline-icon" size={13}/>}</strong>
        <small>{"start" in item ? `${item.phase} · ${item.resource}` : `${item.category} · ${item.priority} priority · due ${item.deadline.replace("T", " ")}`}</small>
        {item.dependencies.length > 0 && <small>After {item.dependencies.map(id => rows.find(row => row.id === id)?.title ?? id).join(", ")}</small>}
        {"notes" in item && item.notes && <small>{item.notes}</small>}
      </div>
      <button className="icon-button" aria-label={`Edit ${item.title}`} onClick={() => {setError(""); setEditing(item.id);}}><Pencil size={16}/></button>
      <button className="icon-button" aria-label={`Delete ${item.title}`} onClick={() => remove(item.id, item.title)}><Trash2 size={16}/></button>
    </li>)}</ol>
  </section>;
}

