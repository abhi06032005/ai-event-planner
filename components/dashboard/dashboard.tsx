"use client";

import { useState, type FormEvent } from "react";
import { CalendarDays, CircleCheck, ClipboardList, Download, FlaskConical, Mic, Pencil, Printer, Trash2, Users, Wallet } from "lucide-react";
import { AgentPanel } from "../agents/activity";
import { useAssistant } from "../assistant/assistant-provider";
import { BudgetManager, TimelineManager } from "./management";
import { PlanEvidence } from "./plan-evidence";
import { ReplanRequest, type Activity, type Plan, type Replan } from "@/lib/schemas/plan";
import { exportEvent, replacePlan, type LocalEvent } from "@/lib/storage/events";
import { dateLabel, localDate, money, toMinor } from "@/lib/utils/format";
import { validatePlan } from "@/lib/validation/plan";

const tabs = ["Overview", "Budget", "Schedule", "Checklist", "Risks & audit", "Vendors", "What If?"] as const;
export type Tab = typeof tabs[number];
const statusLabels = {approved: "Approved", "needs-review": "Needs review", edited: "Edited since audit"};

function Status({plan}: {plan: Plan}) {
  return <span className={`status ${plan.status === "approved" ? "completed" : "rejected"}`}>{statusLabels[plan.status]}</span>;
}
function Findings({plan}: {plan: Plan}) {
  return <>
    {!plan.risks.length && !plan.audit.issues.length && !plan.validationIssues.length && <p className="muted">No findings are recorded for this plan.</p>}
    <ul className="finding-list">{plan.risks.map(risk => <li key={risk.id}><strong>{risk.title}</strong><span className="status">{risk.severity}</span><p>{risk.explanation}</p><p>{risk.mitigation}</p></li>)}
      {[...plan.validationIssues, ...plan.audit.issues].map((issue, index) => <li key={index}><strong>{issue.explanation}</strong><span className="status rejected">{issue.severity}</span><p>{issue.correction}</p></li>)}</ul>
    {plan.audit.recommendations.length > 0 && <><h3>Recommendations</h3><ul className="bullets">{plan.audit.recommendations.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
  </>;
}

function Report({event}: {event: LocalEvent}) {
  const {plan, name} = event;
  const currency = plan.requirements.currency;
  return <article className="print-report">
    <h1>{name}</h1><p>{plan.requirements.type} · {plan.requirements.date} · {plan.requirements.guests} guests · {money(plan.requirements.budget, currency)}</p><p>{plan.overview}</p>
    <h2>Budget estimates and actual expenses</h2>
    <table><thead><tr><th>Category</th><th>Planned</th><th>Actual</th></tr></thead><tbody>
      {plan.budget.categories.map(category => <tr key={category.id}><td>{category.name}</td><td>{money(category.total, currency)}</td><td>{money(event.expenses.filter(item => item.categoryId === category.id).reduce((sum, item) => sum + item.amount, 0), currency)}</td></tr>)}
      <tr><td>Total recorded</td><td>{money(plan.budget.categories.reduce((sum, category) => sum + category.total, 0), currency)}</td><td>{money(event.expenses.reduce((sum, item) => sum + item.amount, 0), currency)}</td></tr>
    </tbody></table>
    <h2>Schedule</h2><ul>{[...plan.schedule.items].sort((a, b) => a.start.localeCompare(b.start)).map(item => <li key={item.id}>{item.start.replace("T", " ")}–{item.end.slice(11)} · {item.title}</li>)}</ul>
    <h2>Checklist</h2><ul>{[...plan.checklist.items].sort((a,b) => a.deadline.localeCompare(b.deadline)).map(item => <li key={item.id}>{item.completed ? "✓" : "○"} {item.title} · {item.deadline.replace("T", " ")} · {item.priority}</li>)}</ul>
    <h2>Risks and validation</h2><Status plan={plan}/><Findings plan={plan}/>
  </article>;
}

export function PlanDiff({before, after}: {before: Plan; after: Plan}) {
  function changes<T extends {id: string}>(old: T[], next: T[], summary: (item: T) => string) {
    const nextIds = new Set(next.map(item => item.id));
    const previous = new Map(old.map(item => [item.id, item]));
    return [...old.filter(item => !nextIds.has(item.id)).map(item => `Removed · ${summary(item)}`),
      ...next.flatMap(item => {
        const last = previous.get(item.id);
        if (!last) return [`Added · ${summary(item)}`];
        return JSON.stringify(last) === JSON.stringify(item) ? [] : [`Updated · ${summary(last)} → ${summary(item)}`];
      })];
  }
  const currency = after.requirements.currency;
  const delta = [
    ["Budget categories", changes(before.budget.categories, after.budget.categories, category => `${category.name} (${money(category.total, currency)})`)],
    ["Schedule", changes(before.schedule.items, after.schedule.items, item => `${item.title} (${item.start.replace("T", " ")}–${item.end.slice(11)})`)],
    ["Checklist", changes(before.checklist.items, after.checklist.items, task => `${task.title} (${task.deadline.replace("T", " ")})`)],
    ["Risks", changes(before.risks, after.risks, risk => risk.title)],
  ] as const;
  return <>
    <dl className="metric-list"><div><dt>Total budget</dt><dd>{money(before.requirements.budget, currency)} → {money(after.requirements.budget, currency)}</dd></div><div><dt>Guests</dt><dd>{before.requirements.guests} → {after.requirements.guests}</dd></div><div><dt>Event date</dt><dd>{before.requirements.date} → {after.requirements.date}</dd></div></dl>
    {delta.map(([title, items]) => <div className="diff" key={title}><h3>{title}</h3>{items.length ? <ul className="bullets">{items.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="muted">No changes</p>}</div>)}
    <h3>Audit findings</h3><Findings plan={after}/>
  </>;
}

export function Dashboard({event, update, remove, replan, busy, activity, cancel, tab, setTab}: {
  event: LocalEvent; update: (event: LocalEvent) => void; remove: () => void;
  replan: (request: Replan) => Promise<Plan | undefined>; busy: boolean; activity: Activity[]; cancel: () => void;
  tab: Tab; setTab: (tab: Tab) => void;
}) {
  const {toggleFloatingVoice} = useAssistant();
  const [proposal, setProposal] = useState<Plan>();
  const [renaming, setRenaming] = useState(false);
  const [feedback, setFeedback] = useState("");
  const {plan} = event;
  const {requirements} = plan;
  const days = Math.round((Date.parse(requirements.date) - Date.parse(localDate())) / 86_400_000);
  const completed = plan.checklist.items.filter(item => item.completed).length;
  const progress = plan.checklist.items.length ? Math.round(completed * 100 / plan.checklist.items.length) : 0;
  const locked = [...plan.schedule.items, ...plan.checklist.items].filter(item => item.locked || ("completed" in item && item.completed));
  function editPlan(next: Plan) {
    const completionOnly = next.schedule === plan.schedule &&
      next.checklist.items.length === plan.checklist.items.length &&
      next.checklist.items.every((item, index) => JSON.stringify({...item, completed: false}) === JSON.stringify({...plan.checklist.items[index], completed: false}));
    const validationIssues = validatePlan(next);
    update({...event, plan: {...next, status: validationIssues.length ? "needs-review" : completionOnly ? plan.status : "edited", validationIssues}});
  }
  async function submitScenario(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    setFeedback("");
    const data = new FormData(form.currentTarget);
    const fields = Object.fromEntries(data);
    const parsed = ReplanRequest.safeParse({previous: plan, expenses: event.expenses, today: localDate(), request: fields.request,
      changes: {
        ...(fields.guests ? {guests: Number(fields.guests)} : {}),
        ...(fields.budget ? {budget: toMinor(String(fields.budget))} : {}),
        ...(fields.date ? {date: fields.date} : {}),
        ...(fields.setting === "any" ? {setting: ""} : fields.setting ? {setting: fields.setting} : {}),
        ...(fields.priorities ? {priorities: fields.priorities} : {}),
      }});
    if (!parsed.success) {setFeedback("Describe a change or provide valid values for a new scenario."); return;}
    const revised = await replan(parsed.data);
    if (revised) setProposal(revised);
  }
  function restore(version: Plan) {
    const candidates = [...version.schedule.items, ...version.checklist.items];
    const compatible = version.requirements.currency === requirements.currency && locked.every(item =>
      candidates.some(candidate => {
        if (candidate.id !== item.id) return false;
        if ("start" in item) return "start" in candidate && JSON.stringify({...candidate, locked: item.locked}) === JSON.stringify(item);
        return "deadline" in candidate && JSON.stringify({...candidate, locked: item.locked, completed: item.completed}) === JSON.stringify(item);
      }));
    if (!compatible) {setFeedback("This version conflicts with a completed task or locked commitment. Review the version and commitments before restoring."); return;}
    const restored = {...version, version: plan.version + 1, createdAt: new Date().toISOString(),
      schedule: {...version.schedule, items: version.schedule.items.map(item => plan.schedule.items.find(current => current.id === item.id && current.locked) ?? item)},
      checklist: {...version.checklist, items: version.checklist.items.map(item => plan.checklist.items.find(current => current.id === item.id && (current.locked || current.completed)) ?? item)}};
    const validationIssues = validatePlan(restored);
    update(replacePlan(event, {...restored, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}));
    setFeedback(`Restored version ${version.version}. Recorded expenses are still available.`);
  }

  return <>
    <div className="dashboard no-print">
      <div className="dashboard-heading"><div><div className="event-label">{requirements.type} <Status plan={plan}/></div>
        {renaming ? <form className="rename" onSubmit={form => {form.preventDefault(); const name = String(new FormData(form.currentTarget).get("name")).trim(); if (name) {update({...event, name}); setRenaming(false);}}}>
          <input name="name" aria-label="Event name" required maxLength={100} defaultValue={event.name}/><button className="button primary">Save name</button><button type="button" className="button outline" onClick={() => setRenaming(false)}>Cancel</button>
        </form> : <h1 className="page-title">{event.name} <button className="icon-button" disabled={busy || !!proposal} aria-label="Rename event" onClick={() => setRenaming(true)}><Pencil size={18}/></button></h1>}
        <p className="muted">{dateLabel(requirements.date)}{requirements.location && ` · ${requirements.location}`} · Version {plan.version}</p></div>
        <div className="actions">
          <button type="button" className="button outline" onClick={() => {
            document.querySelector('[aria-label="Voice assistant"]')?.scrollIntoView({behavior: "smooth", block: "start"});
            toggleFloatingVoice();
          }}><Mic size={16}/> Voice update</button>
          <button className="button outline" onClick={() => exportEvent(event)}><Download size={16}/> JSON</button><button className="button outline" onClick={() => window.print()}><Printer size={16}/> Print / PDF</button>
          <button aria-label="Delete event" className="icon-button danger" disabled={busy || !!proposal} onClick={() => {if (window.confirm(`Delete “${event.name}” and its versions from this browser?`)) remove();}}><Trash2 size={19}/></button></div>
      </div>
      <nav className="tabs" aria-label="Plan sections">{tabs.map(item => <button key={item} aria-current={tab === item ? "page" : undefined} onClick={() => {setTab(item); setFeedback("");}} disabled={(busy || !!proposal) && item !== "What If?"}>{item === "What If?" && <FlaskConical size={16}/>} {item}</button>)}</nav>
      {feedback && <p className="notice" role="status">{feedback}</p>}
      {tab === "Overview" && <>
        <div className="stats">
          <div className="card stat" data-highlight-id="stat-date"><CalendarDays size={19}/><span>Event countdown</span><strong>{days > 0 ? `${days} days` : days === 0 ? "Today" : "Event passed"}</strong></div>
          <div className="card stat" data-highlight-id="stat-budget"><Wallet size={19}/><span>Total budget</span><strong>{money(requirements.budget, requirements.currency)}</strong><small>{money(Math.round(requirements.budget / requirements.guests), requirements.currency)} per guest</small></div>
          <div className="card stat" data-highlight-id="stat-guests"><Users size={19}/><span>Guest count</span><strong>{requirements.guests.toLocaleString()}</strong></div>
          <div className="card stat" data-highlight-id="stat-tasks"><ClipboardList size={19}/><span>Tasks complete</span><strong>{completed}/{plan.checklist.items.length}</strong><progress value={progress} max={100} aria-label="Checklist completion"/></div>
        </div>
        <div className="dashboard-grid"><section className="card panel"><h2>Event overview</h2><p>{plan.overview}</p>{plan.assumptions.length > 0 && <><h3>Planning assumptions</h3><ul className="bullets">{plan.assumptions.map((note, index) => <li key={index}>{note}</li>)}</ul></>}</section>
          <section className="card panel" data-highlight-id="audit-findings"><h2>Risks requiring attention</h2><Findings plan={plan}/></section></div>
      </>}
      {tab === "Budget" && <BudgetManager event={event} update={update}/>}
      {tab === "Schedule" && <TimelineManager key="schedule" plan={plan} update={editPlan} mode="schedule"/>}
      {tab === "Checklist" && <TimelineManager key="checklist" plan={plan} update={editPlan} mode="checklist"/>}
      {tab === "Risks & audit" && <><div className="dashboard-grid">
        <section className="card panel" data-highlight-id="audit-findings"><div className="panel-heading"><h2>Audit results</h2><Status plan={plan}/></div><Findings plan={plan}/></section>
        <section className="card panel"><h2>Revision history</h2>
          {event.versions.length === 0 && <p className="muted">No earlier plan versions are saved.</p>}
          {event.versions.map((version, index) => <div className="version" key={`${version.createdAt}-${index}`}><span>Version {version.version} · {dateLabel(version.createdAt)}</span><button className="button outline" onClick={() => restore(version)}>Restore</button></div>)}
        </section></div>
        {activity.length > 0 && <div className="voice-followup"><AgentPanel activity={activity} busy={busy} cancel={cancel}/></div>}
        <div className="voice-followup"><PlanEvidence plan={plan}/></div></>}
      {tab === "Vendors" && <section className="card panel"><h2>Vendor requirements</h2><p className="muted">Planning estimates. Confirm availability and pricing directly with suppliers.</p>
        {!plan.checklist.vendors.length && <p className="muted">No vendor requirements were listed.</p>}
        <div className="vendor-grid">{plan.checklist.vendors.map(vendor => <article key={vendor.id}><h3>{vendor.name}</h3><p><strong>Estimated quantity</strong> {vendor.quantity}</p><p>{vendor.requirements}</p><strong>Questions to ask</strong><ul className="bullets">{vendor.questions.map((question, index) => <li key={index}>{question}</li>)}</ul></article>)}</div>
        {plan.checklist.dietaryActions.length > 0 && <><h3>Dietary arrangements</h3><ul className="bullets">{plan.checklist.dietaryActions.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
        {plan.checklist.accessibilityActions.length > 0 && <><h3>Accessibility arrangements</h3><ul className="bullets">{plan.checklist.accessibilityActions.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
      </section>}
      {tab === "What If?" && <div className="planner-layout">
        <section className="card panel"><div className="panel-heading"><h2>{proposal ? "Review proposed changes" : "What If?"}</h2>{proposal && <Status plan={proposal}/>}</div>
          {proposal ? <><PlanDiff before={plan} after={proposal}/><div className="actions"><button className="button primary" onClick={() => {update(replacePlan(event, proposal)); setProposal(undefined); setTab("Overview");}}><CircleCheck size={17}/> Accept Changes</button><button className="button outline" onClick={() => setProposal(undefined)}>Cancel</button></div></> :
          <form onSubmit={submitScenario}><p className="muted">Try a new scenario and review the proposed plan before applying it.</p>
            {locked.length > 0 && <p className="notice">{locked.length} completed or locked commitments will carry over.</p>}
            <fieldset disabled={busy} className="fields">
              <label>Guest count<input name="guests" type="number" min={1} max={100000} placeholder={String(requirements.guests)}/></label>
              <label>Total budget ({requirements.currency})<input name="budget" inputMode="decimal" placeholder={String(requirements.budget / 100)}/></label>
              <label>Event date<input type="date" name="date" min={localDate()}/></label>
              <label>Venue setting<select name="setting"><option value="">Keep current setting</option><option value="any">Any setting</option><option value="indoor">Indoor</option><option value="outdoor">Outdoor</option></select></label>
              <label className="full">Priorities<input name="priorities" maxLength={600} placeholder={requirements.priorities || "e.g. Prioritize catering"}/></label>
              <label className="full">What should change?<textarea name="request" maxLength={1000} placeholder="e.g. Add vegetarian catering without increasing the budget." rows={3}/></label>
              <div className="full"><button className="button primary"><FlaskConical size={17}/> {busy ? "Exploring scenario…" : "Generate proposal"}</button></div>
            </fieldset></form>}
        </section>
        <AgentPanel activity={activity} busy={busy} cancel={cancel}/>
      </div>}
    </div>
    <Report event={event}/>
  </>;
}

