"use client";

import { Activity as Pulse, ArrowRight, Check, RotateCcw } from "lucide-react";
import type { Activity } from "@/lib/schemas/plan";
import { Mascot } from "./mascot";
import { agentGreeting, agentIds, personas } from "./personas";

export function AgentPanel({activity, busy, cancel}: {activity: Activity[]; busy: boolean; cancel?: () => void}) {
  const snapshot = activity.at(-1);
  const focus = busy ? snapshot?.agent ?? "mastermind" : undefined;
  const sections = [["budget", "Budget"], ["schedule", "Schedule"], ["checklist", "Checklist & vendors"]] as const;
  return <aside className="card agents-card">
    <div className="section-heading"><div className="tile"><Pulse size={20}/></div><div><h2>Agent workspace</h2><p>{busy ? "Follow the live handoffs." : "Review the agent handoffs and checks."}</p></div></div>
    <div className="workflow" aria-label="Mastermind delegates to Workhorse. Devil’s Advocate audits and sends corrections back to Workhorse.">
      {agentIds.map((id, index) => {
        const agent = personas[id];
        const latest = activity.findLast(item => item.agent === id);
        const status = latest?.status ?? "waiting";
        const greeting = activity.findLast(item => item.agent === id && agentGreeting(item));
        return <div className="agent-step" key={id}>
          {index > 0 && <div className="agent-handoff" data-active={focus === id}><ArrowRight size={14}/></div>}
          <article className={`agent agent-stage stage-${status}`} data-agent={id} data-active={focus === id}>
            <div className="agent-stage-head"><div className="agent-mascot"><Mascot agent={id} size="card"/></div><div><strong>{agent.name}</strong><small>{agent.role}</small></div></div>
            <span className={`status ${status}`}>{status === "completed" && <Check size={11}/>} {status}</span>
            {greeting && <p key={greeting.at} className="agent-greeting">{agentGreeting(greeting)}</p>}
            {latest && <p key={latest.at + latest.message} className="agent-stage-message">{latest.message}</p>}
          </article>
        </div>;
      })}
    </div>
    {activity.some(item => item.section) && <div className="agent-sections">
      {sections.map(([id, title]) => {
        const latest = activity.findLast(item => item.section === id);
        const status = !busy && snapshot?.kind === "finalized" && snapshot.status === "completed" ? "Ready" :
          !latest ? "Waiting" : latest.kind === "issue" ? "Review needed" :
          latest.kind === "revision" || (latest.status === "revising" && latest.kind === "started") ? "Revising" :
          latest.kind === "completed" || latest.kind === "revised" ? "Draft ready" : latest.kind === "assigned" ? "Queued" : "Working";
        return <div key={id} data-status={status}><strong>{title}</strong><span>{status}</span></div>;
      })}
    </div>}
    <div className={`feedback ${busy && snapshot?.status === "revising" ? "feedback-active" : ""}`}><RotateCcw size={14}/> Audit findings loop back to Workhorse.</div>
    {busy && cancel && <div className="activity-head"><button className="text-button" onClick={cancel}>Cancel run</button></div>}
    {busy && activity.length > 0 && <div className="live-activity-window" role="log" aria-label="Latest agent actions" aria-live="polite">
      <h3>Live activity <span>{activity.length} updates</span></h3>
      <ol>{activity.slice(-4).reverse().map((item, index) => <li key={`${item.at}-${item.message}-${index}`}><span className="live-activity-dot" data-status={item.status}/><div><strong>{personas[item.agent].name}</strong><p>{item.message}</p></div><time dateTime={item.at} suppressHydrationWarning>{new Date(item.at).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit", second: "2-digit"})}</time></li>)}</ol>
    </div>}
    {activity.length > 0 && <details className="line-details activity-details">
      <summary>Agent execution details ({activity.length})</summary>
      <ol className="activity" role="log" aria-label="Agent activity" aria-live="polite">
        {[...activity].reverse().map((item, index) => <li key={activity.length - index}><time dateTime={item.at} suppressHydrationWarning>{new Date(item.at).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit", second: "2-digit"})}</time><div><strong>{personas[item.agent].name}</strong><p>{item.message}</p></div></li>)}
      </ol>
    </details>}
  </aside>;
}

