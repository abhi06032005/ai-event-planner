import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readSession, SESSION_COOKIE } from "@/lib/auth/session";
import Link from "next/link";
import { ArrowLeft, ArrowRight, AudioLines, CalendarDays, Download, Users, Wallet } from "lucide-react";
import { AgentPanel } from "@/components/agents/activity";
import { PlanEvidence } from "@/components/dashboard/plan-evidence";
import { SavedEvent } from "@/lib/storage/events";
import { dateLabel, money } from "@/lib/utils/format";
import snapshot from "@/public/examples/signal-and-spark.json";

export const metadata = {title: "Real planning run | EventPilot AI",
  description: "Explore an actual Gemini-generated event plan and the three agents’ recorded handoffs."};

export default async function ExamplePage() {
  const session = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) redirect("/");
  const {name, plan, activity} = SavedEvent.parse(snapshot);
  const {requirements} = plan;
  const currency = requirements.currency;
  const allocated = plan.budget.categories.reduce((sum, category) => sum + category.total, 0);
  return <div className="voice-app">
    <a className="skip-link no-print" href="#main-content">Skip to main content</a>
    <header className="voice-top no-print">
      <Link className="voice-brand" href="/"><span><AudioLines size={22}/></span> EventPilot<span className="brand-ai">AI</span></Link>
      <Link className="voice-nav" href="/"><ArrowLeft size={16}/> Planner</Link>
    </header>
    <main id="main-content" className="voice-page example-page">
      <section className="card panel example-intro">
        <div className="event-label">Recorded live Gemini run <span className={`status ${plan.status === "approved" ? "completed" : "rejected"}`}>{plan.status === "approved" ? "Approved" : "Needs review"}</span></div>
        <h1 className="page-title">{name}</h1>
        <p>{plan.overview}</p>
        <div className="actions">
          <a href="#agent-run" className="button primary">Inspect agent handoffs <ArrowRight size={16}/></a>
          <a href="/examples/signal-and-spark.json" download className="button outline"><Download size={16}/> Example JSON</a>
        </div>
        <p className="example-caption">Captured {dateLabel(plan.createdAt)}. You can explore this saved output without an API key.</p>
      </section>
      <div className="stats example-stats">
        <div className="card stat"><Users size={19}/><span>Guests</span><strong>{requirements.guests}</strong></div>
        <div className="card stat"><Wallet size={19}/><span>Budget</span><strong>{money(requirements.budget,currency)}</strong></div>
        <div className="card stat"><CalendarDays size={19}/><span>Event date</span><strong>{dateLabel(requirements.date)}</strong></div>
        <div className="card stat"><span>Correction rounds</span><strong>{plan.revisions.length}</strong><small>Maximum two rounds</small></div>
      </div>
      <div className="example-part" id="agent-run"><AgentPanel activity={activity} busy={false}/></div>
      <div className="example-part"><PlanEvidence plan={plan}/></div>
      <section className="card panel example-part" aria-labelledby="example-request"><h2 id="example-request">Event brief</h2>
        <div className="example-brief">{[
          ["Event", requirements.type], ["Location", requirements.location], ["Priorities", requirements.priorities],
          ["Details", requirements.details], ["Dietary needs", requirements.dietary], ["Accessibility", requirements.accessibility],
        ].filter(([,value])=>value).map(([label,value])=><div key={label}><strong>{label}</strong><p>{value}</p></div>)}</div>
        {plan.assumptions.length > 0 && <><h3>Planning assumptions</h3><ul className="bullets">{plan.assumptions.map((item,index)=><li key={index}>{item}</li>)}</ul></>}
      </section>
      <div className="dashboard-grid example-part">
        <section className="card panel"><h2>Budget breakdown</h2><p>Estimated allocation {money(allocated,currency)}.</p>
          <dl className="metric-list">{plan.budget.categories.map(category=><div key={category.id}><dt>{category.name}</dt><dd>{money(category.total,currency)}</dd></div>)}</dl>
        </section>
        <section className="card panel"><h2>Day-of schedule</h2>
          <ol className="rows timeline">{[...plan.schedule.items].sort((a,b)=>a.start.localeCompare(b.start)).map(item=><li key={item.id}>
            <div className="time-block"><strong>{item.start.slice(11)}–{item.end.slice(11)}</strong></div>
            <div><strong>{item.title}</strong><small>{item.resource} · {item.phase}</small></div>
          </li>)}</ol>
        </section>
      </div>
      <section className="card panel example-part"><h2>Preparation checklist</h2>
        <ol className="rows">{[...plan.checklist.items].sort((a,b)=>a.deadline.localeCompare(b.deadline)).map(item=><li key={item.id}>
          <div><strong>{item.title}</strong><small>{item.category} · due {item.deadline.replace("T"," ")}</small></div>
          <span className="status">{item.priority}</span>
        </li>)}</ol>
      </section>
      <footer className="example-part"><Link className="button primary" href="/">Plan your own event <ArrowRight size={16}/></Link></footer>
    </main>
  </div>;
}

