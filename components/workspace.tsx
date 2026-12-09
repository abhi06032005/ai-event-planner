"use client";

import Link from "next/link";
import { ArrowRight, AudioLines, CalendarDays, Check, ChevronDown, ChevronRight, CircleHelp, FolderOpen, Keyboard, Mic, MicOff, Plus, Radio, Sparkles, Square, Volume2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AgentPanel } from "./agents/activity";
import { Mascot } from "./agents/mascot";
import { agentGreeting, agentIds, personas, type AgentId } from "./agents/personas";
import { useAssistant } from "./assistant/assistant-provider";
import { Dashboard, PlanDiff, type Tab } from "./dashboard/dashboard";
import { EventForm } from "./planner/event-form";
import { useSpeech } from "./voice/use-speech";
import { useRecording } from "./voice/use-recording";
import { ChecklistItem, EventRequirements, Expense, ReplanRequest, ScheduleItem, validRequirements, type Plan, type Replan, type Requirements } from "@/lib/schemas/plan";
import { exportEvent, replacePlan, type LocalEvent } from "@/lib/storage/events";
import { dateLabel, localDate, money } from "@/lib/utils/format";
import { validatePlan } from "@/lib/validation/plan";
import { spokenAmount, spokenDate, spokenNumber, spokenTime, spokenType, starterDetails } from "@/lib/voice/interpret";

const opening = personas.mastermind.introduction;
const example = "Plan a birthday tomorrow for 100 guests with a budget of 50,000 rupees";
const tabs: Record<string, Tab> = {
  overview: "Overview", budget: "Budget", expenses: "Budget", schedule: "Schedule",
  checklist: "Checklist", tasks: "Checklist", risks: "Risks & audit", audit: "Risks & audit", vendors: "Vendors", "what if": "What If?",
};
const hints = [
  ["Plan a birthday", "Tell me the date, guest count, and budget in one sentence, or I’ll guide you."],
  ["Show my events", "Say “open” followed by the name of a saved event."],
  ["What can I say?", "Ask for a budget, schedule, checklist, expense update, or What If scenario."],
] as const;
const normalize = (text: string) => text.trim().replace(/[.?!]+$/, "").toLowerCase();
type Turn = {role: "assistant" | "user"; text: string; agent?: AgentId};

export function Workspace() {
  const {
    eventsStore: store,
    currentEvent: current,
    screen,
    setScreen,
    tab,
    setTab,
    draft,
    setDraft,
    proposal,
    setProposal,
    busy,
    activity,
    setActivity,
    partialDraft,
    notice,
    setNotice,
    runMultiAgentPlan,
    cancelActiveWork,
    sendAssistantText,
    toggleFloatingVoice,
    assistantState,
    assistantError,
    conversation,
  } = useAssistant();
  const {events, select, save, remove, ready} = store;
  const [reply, setReply] = useState<string>(opening);
  const [speaker, setSpeaker] = useState<AgentId>("mastermind");
  const [heard, setHeard] = useState("");
  const [typed, setTyped] = useState("");
  const [keyboard, setKeyboard] = useState(true);
  const [help, setHelp] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [recordingDraft, setRecordingDraft] = useState(false);
  const [confirm, setConfirm] = useState<{message: string; action: () => void}>();
  const commandInput = useRef<HTMLInputElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const voice = useSpeech(onCommand, () => {
    setReply("Browser live speech is unavailable here — switched to Groq Whisper voice mode.");
    toggleFloatingVoice();
  });
  const recording = useRecording(text => {
    setTyped(text);
    setRecordingDraft(true);
    setKeyboard(true);
    requestAnimationFrame(() => commandInput.current?.focus());
  });
  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [turns, voice.interim]);

  function addTurn(role: Turn["role"], text: string, agent?: AgentId) {
    setTurns(previous => [...previous.slice(-15), {role, text, agent}]);
  }

  function say(message: string, agent: AgentId = "mastermind", preview = false) {
    setReply(message);
    setSpeaker(agent);
    addTurn("assistant", message, agent);
    voice.speak(message, {...personas[agent].voice, preview});
  }

  async function run(payload: {requirements: Requirements; today: string} | Replan) {
    if (busy) return;
    say("I’ll get the crew. You can say cancel planning at any time.");
    const greeted = new Set<AgentId>();
    const result = await runMultiAgentPlan(payload, item => {
      const greeting = agentGreeting(item);
      if (greeting && !greeted.has(item.agent)) {
        greeted.add(item.agent);
        addTurn("assistant", greeting, item.agent);
        voice.speak(greeting, {...personas[item.agent].voice, onlyWhenQuiet: true});
      }
    });
    if (!result.plan && notice) say(notice);
    return result.plan;
  }

  async function generate(requirements: Requirements) {
    const result = await runMultiAgentPlan({requirements, today: localDate()});
    if (!result.plan) return;
    const id = crypto.randomUUID();
    save({id, name: requirements.name || requirements.type, plan: result.plan, expenses: [], versions: [], activity: result.activity});
    select(id);
    setDraft(undefined);
    setTab("Overview");
    say(result.plan.status === "approved" ? "You’ve got my stamp! Your plan is ready. Say show budget, show schedule, or show checklist." :
      "I left a few notes on your plan. Say show risks to hear what still needs attention.", "auditor");
  }

  function open(event?: LocalEvent) {
    if (busy) return;
    select(event?.id);
    setDraft(undefined); setProposal(undefined); setConfirm(undefined);
    setNotice(""); setActivity([]); setTab("Overview");
    if (event) say("Opened " + event.name + ". Say show budget, schedule, or checklist.");
  }

  function navigate(next: "new" | "events") {
    if (busy) return;
    open();
    setScreen(next);
    say(next === "new" ? opening : events.length ? "Say open followed by an event name. " + events.slice(0, 5).map(event => event.name).join(", ") + "." : "You don't have saved events yet. Say plan an event to start.");
  }

  function stage(next: Partial<Requirements>) {
    setDraft(next);
    if (!next.type) {say("Party hats or name badges? What kind of event are we planning?"); return;}
    if (!next.date) {say("I’ve got my calendar open! When is the event? Try tomorrow, or May twentieth."); return;}
    if (!next.guests) {say("Let me count the chairs. How many guests are coming?", "workhorse"); return;}
    if (!next.budget) {say("Calculator time! What’s your total budget? Try fifty thousand rupees.", "workhorse"); return;}
    const parsed = validRequirements(localDate()).safeParse(next);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue.path[0];
      if (field === "date" || field === "guests" || field === "budget" || field === "type") {
        setDraft({...next, [field]: undefined});
      }
      say("Hold that thought. " + issue.message, "auditor");
      return;
    }
    const requirements = parsed.data;
    const extra = requirements.details ? "Want to add anything else? Try location Pune." :
      requirements.type === "Birthday" ? "Cake or a DJ? Say details and tell me what you want." :
      requirements.type === "Wedding" ? "Any ceremonies or photography? Say details to add them." :
      requirements.type === "Hackathon" ? "Need mentors, judging, or prizes? Say details to add them." :
      "Any must-haves? Say details and tell me what matters.";
    say(requirements.type + " on " + dateLabel(requirements.date) + ", for " + requirements.guests + " guests, with " +
      money(requirements.budget, requirements.currency) + ". Say generate when you’re ready. " + extra);
  }

  function updateDraft(text: string, command: string) {
    const next = {...draft};
    const detail = text.match(/^(?:set\s+)?(event name|name|location|venue setting|setting|priorities|dietary requirements|accessibility requirements|instructions|details|start time|end time|currency|event date|date|guest count|guests|total budget|budget)\s+(?:to\s+)?(.+)$/i);
    if (detail) {
      const field = detail[1].toLowerCase();
      const value = detail[2];
      if (field.includes("name")) next.name = value;
      else if (field === "location") next.location = value;
      else if (field.includes("setting")) {
        if (!/^(indoor|outdoor|any)$/i.test(value)) {say("Say setting indoor, setting outdoor, or setting any."); return;}
        next.setting = value.toLowerCase() === "any" ? "" : value.toLowerCase() as "indoor" | "outdoor";
      } else if (field.includes("dietary")) next.dietary = value;
      else if (field.includes("accessibility")) next.accessibility = value;
      else if (field === "priorities") next.priorities = value;
      else if (field === "instructions") next.instructions = value;
      else if (field === "details") next.details = value;
      else if (field === "start time" || field === "end time") {
        const time = spokenTime(value);
        if (!time) {say("Say a time like 9 AM or 18:30."); return;}
        if (field === "start time") next.start = time;
        else next.end = time;
        if (next.start && next.end && next.start >= next.end) {say("End time must be after start time."); return;}
      } else if (field === "currency") {
        const currency = EventRequirements.shape.currency.safeParse(value.toUpperCase());
        if (!currency.success) {say("Say a currency code like INR or USD."); return;}
        next.currency = currency.data;
      } else if (field.includes("date")) next.date = spokenDate(value) || undefined;
      else if (field.includes("guest")) next.guests = spokenNumber(value);
      else {next.budget = spokenAmount(value); next.currency = starterDetails(text).currency ?? next.currency;}
    } else if (!next.type) next.type = spokenType(command);
    else if (!next.date) next.date = spokenDate(command) || undefined;
    else if (!next.guests) next.guests = spokenNumber(command.replace(/\s+(guests|people|participants)$/, ""));
    else if (!next.budget) {
      next.budget = spokenAmount(command);
      next.currency = starterDetails("budget " + command).currency ?? next.currency;
    } else {say("Say generate to build the plan, or specify a field such as location or dietary requirements."); return;}
    stage(next);
  }

  function section(event: LocalEvent, next: Tab) {
    setTab(next);
    const {plan, expenses} = event;
    const requirements = plan.requirements;
    if (next === "Budget") {
      const actual = expenses.reduce((sum, expense) => sum + expense.amount, 0);
      say("Budget " + money(requirements.budget, requirements.currency) + ". Spent " + money(actual, requirements.currency) + ". Remaining " + money(requirements.budget - actual, requirements.currency) + ".");
    } else if (next === "Checklist") {
      const pending = plan.checklist.items.filter(item => !item.completed);
      say(pending.length ? pending.length + " tasks remain. " + pending.slice(0, 4).map(item => item.title).join(". ") + "." : "There are no pending tasks.");
    } else if (next === "Schedule") {
      const items = [...plan.schedule.items].sort((a, b) => a.start.localeCompare(b.start));
      say(items.length ? items.slice(0, 5).map(item => item.start.slice(11) + ", " + item.title).join(". ") + "." : "The schedule has no activities.");
    } else if (next === "Risks & audit") {
      const findings = [...plan.risks.map(risk => risk.title), ...plan.validationIssues.map(issue => issue.explanation), ...plan.audit.issues.map(issue => issue.explanation)];
      say(findings.length ? findings.slice(0, 4).join(". ") : "The plan has no recorded findings.");
    } else if (next === "Vendors") {
      say(plan.checklist.vendors.length ? plan.checklist.vendors.map(vendor => vendor.name).slice(0, 5).join(", ") + "." : "No vendor requirements have been recorded.");
    } else if (next === "What If?") say("Describe a scenario, like what if we invite fifty more guests.");
    else say(plan.overview);
  }

  function editPlan(event: LocalEvent, plan: Plan, text: string) {
    const validationIssues = validatePlan(plan);
    save({...event, plan: {...plan, validationIssues, status: validationIssues.length ? "needs-review" : "edited"}});
    say(validationIssues.length ? text + " " + validationIssues[0].explanation : text);
  }

  async function propose(event: LocalEvent, request: string) {
    const input = ReplanRequest.safeParse({previous: event.plan, request, expenses: event.expenses, changes: {}, today: localDate()});
    if (!input.success) {say("Describe a change to your event."); return;}
    say("I’ll get the crew. You can say cancel planning at any time.");
    const result = await runMultiAgentPlan(input.data);
    if (!result.plan) return;
    setProposal({id: event.id, plan: result.plan, activity: result.activity});
    say("The proposal is ready for " + result.plan.requirements.guests + " guests, with a budget of " + money(result.plan.requirements.budget, result.plan.requirements.currency) +
      (result.plan.status === "approved" ? ". " : ". Some findings need review. ") + "Say accept changes or cancel.");
  }

  function accept() {
    if (!current || current.id !== proposal?.id) return;
    save({...replacePlan(current, proposal.plan), activity: proposal.activity});
    setProposal(undefined); setTab("Overview");
    say("Changes accepted.");
  }

  function manage(event: LocalEvent, text: string) {
    const {plan, expenses} = event;
    const expense = text.match(/^(add|edit|delete) expense (.+)$/i);
    if (expense) {
      const [,, detail] = expense;
      const parts = detail.match(/^(.+?)\s+(?:for|to)\s+(.+)$/i);
      const verb = expense[1].toLowerCase();
      if (verb !== "delete" && !parts) {say("Say add expense deposit for five hundred."); return true;}
      const name = parts?.[1] ?? detail;
      const existing = expenses.find(item => normalize(item.name) === normalize(name));
      if (verb !== "add" && !existing) {say("I couldn’t find that expense. Say its recorded name."); return true;}
      setTab("Budget");
      if (verb === "delete") {
        const message = "Delete expense " + name + "? Say confirm or cancel.";
        setConfirm({message, action: () => {save({...event, expenses: expenses.filter(item => item.id !== existing?.id)}); say("Expense deleted.");}});
        say(message);
        return true;
      }
      const record = Expense.safeParse({id: existing && verb === "edit" ? existing.id : crypto.randomUUID(),
        name, amount: spokenAmount(parts![2]), date: verb === "edit" ? existing?.date : localDate(), categoryId: verb === "edit" ? existing?.categoryId : null});
      if (!record.success || (verb === "add" && expenses.length >= 250)) {say("Give an expense name and a positive amount, or check the 250 expense limit."); return true;}
      save({...event, expenses: verb === "edit" ? expenses.map(item => item.id === existing?.id ? record.data : item) : [...expenses, record.data]});
      say("Expense " + name + " recorded for " + money(record.data.amount, plan.requirements.currency) + ".");
      return true;
    }
    const taskCommand = text.match(/^(complete|reopen|add|edit|delete|lock|unlock)(?: task| checklist item)\s+(.+)$/i);
    if (taskCommand) {
      const [, verb, detail] = taskCommand;
      const parts = detail.match(/^(.+?)\s+due\s+(.+)$/i);
      const title = parts?.[1] ?? detail;
      const existing = plan.checklist.items.find(task => normalize(task.title) === normalize(title));
      if (verb.toLowerCase() !== "add" && !existing) {say("I couldn’t find that task. Say its full title."); return true;}
      setTab("Checklist");
      const action = verb.toLowerCase();
      if (action === "delete") {
        const message = "Delete task " + title + "? Say confirm or cancel.";
        setConfirm({message, action: () => editPlan(event, {...plan, checklist: {...plan.checklist, items: plan.checklist.items
          .filter(task => task.id !== existing?.id).map(task => ({...task, dependencies: task.dependencies.filter(id => id !== existing?.id)}))}}, "Task deleted.")});
        say(message); return true;
      }
      if (action === "complete" || action === "reopen") {
        const next = {...plan, checklist: {...plan.checklist,
          items: plan.checklist.items.map(task => task.id === existing?.id ? {...task, completed: action === "complete"} : task)}};
        const validationIssues = validatePlan(next);
        save({...event, plan: {...next, validationIssues, status: validationIssues.length ? "needs-review" : plan.status}});
        say(action === "complete" ? "Task complete." : "Task reopened."); return true;
      }
      const date = parts && spokenDate(parts[2]);
      if ((action === "add" || action === "edit") && (!date || date > plan.requirements.date)) {say("Say add task, its title, then due and a date on or before the event."); return true;}
      const record = ChecklistItem.safeParse({...existing, id: existing?.id ?? crypto.randomUUID(), title,
        category: existing?.category ?? "Preparation", priority: existing?.priority ?? "medium",
        deadline: date ? date + "T08:00" : existing?.deadline, dependencies: existing?.dependencies ?? [],
        activityId: existing?.activityId ?? null,
        locked: action === "lock" || (action !== "unlock" && !!existing?.locked)});
      if (!record.success || (!existing && plan.checklist.items.length >= 45)) {say("The task details are invalid or the checklist is full."); return true;}
      editPlan(event, {...plan, checklist: {...plan.checklist, items: existing ? plan.checklist.items.map(task => task.id === existing.id ? record.data : task) :
        [...plan.checklist.items, record.data]}}, "Task updated.");
      return true;
    }
    const schedule = text.match(/^(add|edit|delete|lock|unlock) activity (.+)$/i);
    if (schedule) {
      const [, verb, detail] = schedule;
      const action = verb.toLowerCase();
      const parts = detail.match(/^(.+?)\s+from\s+(.+?)\s+to\s+(.+)$/i);
      const title = parts?.[1] ?? detail;
      const existing = plan.schedule.items.find(item => normalize(item.title) === normalize(title));
      if (action !== "add" && !existing) {say("I couldn’t find that activity. Say its full title."); return true;}
      setTab("Schedule");
      if (action === "delete") {
        const message = "Delete activity " + title + "? Say confirm or cancel.";
        setConfirm({message, action: () => editPlan(event, {...plan, schedule: {items: plan.schedule.items.filter(item => item.id !== existing?.id)
          .map(item => ({...item, dependencies: item.dependencies.filter(id => id !== existing?.id)}))},
          checklist: {...plan.checklist, items: plan.checklist.items.map(item => item.activityId === existing?.id ? {...item, activityId: null} : item)}}, "Activity deleted.")});
        say(message); return true;
      }
      const starts = parts && spokenTime(parts[2]);
      const ends = parts && spokenTime(parts[3]);
      if ((action === "add" || action === "edit") && (!starts || !ends || starts >= ends)) {say("Say add activity, its title, and times such as from 9 AM to 10 AM."); return true;}
      const record = ScheduleItem.safeParse({...existing, id: existing?.id ?? crypto.randomUUID(), title,
        start: starts ? plan.requirements.date + "T" + starts : existing?.start,
        end: ends ? plan.requirements.date + "T" + ends : existing?.end,
        phase: existing?.phase ?? "event", resource: existing?.resource ?? plan.schedule.items.find(item => item.phase === "event")?.resource ?? "Main venue",
        dependencies: existing?.dependencies ?? [], exclusive: existing?.exclusive ?? true, capacity: existing?.capacity ?? null, notes: existing?.notes ?? "",
        locked: action === "lock" || (action !== "unlock" && !!existing?.locked)});
      if (!record.success || (!existing && plan.schedule.items.length >= 28)) {say("The activity details are invalid or the schedule is full."); return true;}
      editPlan(event, {...plan, schedule: {items: existing ? plan.schedule.items.map(item => item.id === existing.id ? record.data : item) :
        [...plan.schedule.items, record.data]}}, "Activity updated.");
      return true;
    }
    return false;
  }

  function onCommand(value: string) {
    const text = value.trim().replace(/[.?!]+$/, "").slice(0, 1000);
    if (!text) return;
    const command = normalize(text);
    setHeard(text);
    addTurn("user", text);
    if (command === "stop listening") {voice.stop(); setReply("Microphone off."); return;}
    if (busy) {
      if (/^(cancel|stop)( planning| run)?$/.test(command)) cancelActiveWork();
      else say("The agents are still working. Say cancel planning to stop.");
      return;
    }
    if (confirm) {
      if (/^(yes|confirm|confirm delete)$/.test(command)) {setConfirm(undefined); confirm.action();}
      else if (/^(no|cancel)$/.test(command)) {setConfirm(undefined); say("Cancelled.");}
      else say(confirm.message);
      return;
    }
    if (proposal) {
      if (/^(yes|accept|accept changes)$/.test(command)) accept();
      else if (/^(no|cancel|discard|discard changes)$/.test(command)) {setProposal(undefined); say("Proposal discarded.");}
      else say("Say accept changes or cancel to finish the proposal.");
      return;
    }
    if (/^(help|commands|what can i say)$/.test(command)) {
      setHelp(true); say("Say plan an event, show my events, or open an event by name. In a plan, ask for the budget, schedule or checklist, or ask what if."); return;
    }
    if (/^(?:(?:show|open|list) )?(my events|saved events)$/.test(command)) {navigate("events"); return;}
    if (command.startsWith("open ") && !(current && tabs[command.slice(5).replace(/^the\s+/, "")])) {
      const name = command.slice(5).replace(/^event\s+/, "");
      const matches = events.filter(item => normalize(item.name) === name);
      if (matches.length === 1) open(matches[0]);
      else {setScreen("events"); select(); say(matches.length ? "More than one event has that name. Choose one on screen." : "I couldn’t find that event. Say show my events to hear the names.");}
      return;
    }
    if (/^(?:new event|(?:(?:plan|create|start|organize)(?: (?:a|an|new|my))?\s+.+))$/.test(command)) {
      const parsedStarter = starterDetails(text);
      if (!voice.enabled && parsedStarter.type && parsedStarter.date && parsedStarter.guests && parsedStarter.budget) {
        void sendAssistantText(text);
        return;
      }
      select(); setScreen("new"); setNotice(""); setActivity([]);
      stage(parsedStarter);
      return;
    }
    if (draft) {
      if (/^(cancel|start over)$/.test(command)) {setDraft(undefined); say(opening); return;}
      if (/^(generate|generate plan|generate event plan|go ahead|confirm)$/.test(command)) {
        const parsed = validRequirements(localDate()).safeParse(draft);
        if (parsed.success) void generate(parsed.data);
        else stage(draft);
        return;
      }
      updateDraft(text, command); return;
    }
    if (current) {
      const tabName = command.replace(/^(show( me)?|read|open|view)\s+(the\s+)?/, "").replace(/^my\s+/, "");
      if (tabs[tabName]) {section(current, tabs[tabName]); return;}
      if (/^(what if|replan|change|move event|move the event|reduce|increase)\s+/.test(command)) {void propose(current, text); return;}
      const name = text.match(/^rename(?: event)?(?: to)?\s+(.+)$/i)?.[1];
      if (name && name.length <= 100) {save({...current, name}); say("Renamed to " + name + "."); return;}
      if (/^(delete|remove) (this )?event$/.test(command)) {
        const message = "Delete " + current.name + "? Say confirm or cancel.";
        setConfirm({message, action: () => {remove(current.id); open(); setScreen("events"); say("Event deleted.");}});
        say(message); return;
      }
      if (/^(export|download)( (plan|json))?$/.test(command)) {exportEvent(current); say("Plan downloaded."); return;}
      if (/^(print|print plan|save as pdf)$/.test(command)) {window.print(); say("Print view opened."); return;}
      if (manage(current, text)) return;
    }
    const parsed = starterDetails(text);
    if (parsed.type && !current) {stage(parsed); return;}
    void sendAssistantText(text);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTyped("");
    setRecordingDraft(false);
    onCommand(typed);
  }
  function typeCommand() {
    setKeyboard(value => !value);
    if (!keyboard) requestAnimationFrame(() => commandInput.current?.focus());
  }

  const latest = activity.at(-1);
  const featuredAgent = busy ? latest?.agent ?? "mastermind" : speaker;
  const handoffLine = busy && latest ? agentGreeting(latest) : "";
  const latestAssistantTurn = conversation.findLast(item => item.role === "assistant");
  const isAssistantWorking = assistantState !== "idle" && assistantState !== "error";
  const displayReply =
    assistantState !== "idle" && latestAssistantTurn?.text
      ? latestAssistantTurn.text
      : reply !== opening
        ? reply
        : latestAssistantTurn?.text ?? reply;

  const phase =
    assistantState === "listening" || assistantState === "opening" ? "listening" :
    assistantState === "transcribing" ? "transcribing" :
    assistantState === "speaking" ? "speaking" :
    assistantState === "processing" || assistantState === "executing" || busy ? "planning" :
    recording.status !== "idle" ? recording.status : voice.phase;
  const phaseLabel = {
    planning: busy ? "Agents working" : "Thinking & acting",
    listening: "Listening",
    speaking: "Speaking",
    idle: "Ready to listen",
    opening: "Opening microphone",
    recording: "Recording",
    transcribing: "Transcribing with Whisper",
  }[phase];
  const heroSpeakingActive = voice.enabled || assistantState === "listening" || assistantState === "opening";
  function handleHeroVoiceButton() {
    if (isAssistantWorking) {
      toggleFloatingVoice();
      return;
    }
    voice.toggle();
  }
  const visibleActivity = activity.length ? activity : current?.activity ?? [];
  const fields = draft ? [
    {label: "Event", value: draft.type, icon: Sparkles},
    {label: "Date", value: draft.date, icon: CalendarDays},
    {label: "Guests", value: draft.guests, icon: Plus},
    {label: "Budget", value: draft.budget ? money(draft.budget, draft.currency ?? "INR") : undefined, icon: CircleHelp},
  ] : [];
  const nextField = fields.findIndex(field => !field.value);
  const quickAnswers = nextField === 0 ? ["Birthday", "Wedding", "Hackathon"] :
    nextField === 1 ? ["Tomorrow", "Next week"] :
    nextField === 2 ? ["25 guests", "50 guests", "100 guests"] : [];
  return <div className="voice-app">
    <a className="skip-link no-print" href="#main-content">Skip to main content</a>
    <header className="voice-top no-print">
      <button className="voice-brand" onClick={() => navigate("new")} disabled={busy}><span><AudioLines size={22}/></span> EventPilot<span className="brand-ai">AI</span></button>
      <nav aria-label="Workspace"><button className="voice-nav" onClick={() => navigate("events")} disabled={busy}><FolderOpen size={17}/> <span>Saved events</span></button>
        <button className="voice-nav voice-nav-bright" aria-label="New plan" onClick={() => navigate("new")} disabled={busy}><Plus size={17}/> <span>New plan</span></button></nav>
    </header>
    <main id="main-content" className="voice-page">
      {store.error && <div className="notice error no-print" role="alert">{store.error} <button className="text-button" onClick={store.retry}>Retry storage</button></div>}
      {notice && <div className="notice error no-print" role="alert">{notice}</div>}
      <section aria-label="Voice assistant" data-agent={featuredAgent} className={"voice-hero no-print " + (current || screen === "events" ? "compact-voice " : "") + "state-" + phase + (voice.detectingSpeech || assistantState === "listening" ? " speech-detected" : "")}>
        <div className="voice-copy">
          <div className="voice-status"><i/> {phaseLabel}{busy && phase !== "planning" && <span className="voice-run-dot" title="Agents are working"/>}</div>
          {!current && screen !== "events" ? <h1>Plan out <em>loud.</em></h1> : <h2>Voice assistant</h2>}
          <span className="speaker-name">{personas[featuredAgent].name}</span>
          <p className="voice-reply" aria-live="polite">{busy && latest ? [handoffLine, latest.message].filter(Boolean).join(" ") : displayReply}</p>
          {(voice.interim || heard) && <p className={"voice-transcript " + (voice.interim ? "interim" : "")}><Volume2 size={14}/> {voice.interim || heard}{voice.interim && <span className="typing-caret" aria-hidden="true"/>}</p>}
          {(voice.error || assistantError) && <p className="voice-error" role="alert">{voice.error || assistantError}</p>}
          {recording.error && <p className="voice-error" role="alert">{recording.error}</p>}
          <div className="voice-actions">
            <button className="talk-button" aria-label={heroSpeakingActive ? "Turn microphone off" : "Start speaking"} onClick={handleHeroVoiceButton} disabled={recording.status !== "idle"}>
              {heroSpeakingActive ? <MicOff size={19}/> : <Mic size={19}/>} {assistantState === "listening" || assistantState === "opening" ? "Listening · Stop" : voice.enabled ? "Mic on" : "Start speaking"}
            </button>
            <button className="voice-icon" aria-label="Type a command" aria-expanded={keyboard} onClick={typeCommand}><Keyboard size={20}/></button>
            <button className="voice-icon" aria-label="Show voice commands" aria-expanded={help} onClick={() => setHelp(!help)}><CircleHelp size={20}/></button>
          </div>
          {!current && !draft && !busy && screen === "new" && <Link className="example-link" href="/example">Explore a real planning run <ArrowRight size={15}/></Link>}
          {(voice.error || help || recording.status !== "idle") && <div className="recording-controls">
            {recording.status === "idle" ? <button className="text-button" onClick={() => {voice.stop(); void recording.start();}}>Record a voice message</button> :
              <><button className="button outline" onClick={recording.finish} disabled={recording.status !== "recording"}><Square size={13}/> Send recording</button>
                <button className="text-button" onClick={recording.cancel}>Cancel recording</button></>}
            <small>Recording mode sends a short clip to Gemini for transcription.</small>
          </div>}
          {keyboard && <><form className="voice-input" onSubmit={submit}><input ref={commandInput} aria-label="Voice command" value={typed} maxLength={1000} onChange={event => setTyped(event.target.value)} placeholder="Type or speak anything (e.g. Plan a birthday, Food ka budget 5000 badhao…)"/><button className="voice-icon" aria-label="Send command"><ArrowRight size={18}/></button></form>
            {recordingDraft && <p className="recording-review" role="status">Review the transcript, then send it.</p>}</>}
        </div>
        <div className="orb-wrap mascot-stage" aria-hidden="true">
          <div className="orb-grid"/><div className="orb-ring ring-outer"/><div className="orb-ring ring-inner"/>
          <div className="orb-dot dot-a"/><div className="orb-dot dot-b"/>
          <div className="mascot-entry" key={featuredAgent}><Mascot agent={featuredAgent} size="hero" priority={featuredAgent === "mastermind"}/></div>
          <div className="mascot-audio"><div className="voice-bars">{[1, 2, 3, 4, 5].map(bar => <span key={bar}/>)}</div></div>
        </div>
      </section>
      {confirm && <section className="card panel voice-followup no-print"><p>{confirm.message}</p><div className="actions"><button className="button primary" onClick={() => onCommand("confirm")}>Confirm</button><button className="button outline" onClick={() => onCommand("cancel")}>Cancel</button></div></section>}
      {help && <section className="card panel voice-followup no-print"><h2>Voice commands</h2>
        <ul className="voice-help"><li>{example}</li><li>“Open Garden Birthday” or “show my events”</li><li>“Show budget”, “show schedule”, or “show checklist”</li><li>“Add expense deposit for five hundred”</li><li>“Complete task confirm menu”</li><li>“Add activity lunch from 12 PM to 1 PM”</li><li>“What if we invite fifty more guests?”</li><li>“Export plan”, “print plan”, or “stop listening”</li></ul>
      </section>}
      {busy && <div className="voice-followup no-print"><AgentPanel activity={activity} busy cancel={cancelActiveWork}/></div>}
      {busy && <section className="card panel voice-followup partial-preview no-print" aria-live="polite">
        <div className="panel-heading">
          <div>
            <h2>{partialDraft?.requirements ? `${partialDraft.requirements.name || partialDraft.requirements.type} — Building live` : "Building your event plan step by step"}</h2>
            <p className="muted">Watch each AI agent construct and verify your dashboard in real time.</p>
          </div>
          <span className="status working">Live build</span>
        </div>
        <ol className="build-steps">
          <li className={partialDraft?.overview ? "step-done" : "step-active"}><strong>1. Mastermind</strong><small>{partialDraft?.overview ? "Brief & tasks ready" : "Assessing & delegating…"}</small></li>
          <li className={partialDraft?.budget ? "step-done" : partialDraft?.overview ? "step-active" : ""}><strong>2. Budget split</strong><small>{partialDraft?.budget ? `${partialDraft.budget.categories.length} categories` : "Allocating costs…"}</small></li>
          <li className={partialDraft?.schedule ? "step-done" : partialDraft?.overview ? "step-active" : ""}><strong>3. Schedule</strong><small>{partialDraft?.schedule ? `${partialDraft.schedule.items.length} activities` : "Sequencing day-of…"}</small></li>
          <li className={partialDraft?.checklist ? "step-done" : partialDraft?.schedule ? "step-active" : ""}><strong>4. Checklist</strong><small>{partialDraft?.checklist ? `${partialDraft.checklist.items.length} tasks` : "Linking prerequisites…"}</small></li>
          <li className={partialDraft?.audit ? (partialDraft.audit.approved ? "step-done" : "step-revising") : partialDraft?.checklist ? "step-active" : ""}><strong>5. Devil’s Advocate</strong><small>{partialDraft?.audit ? (partialDraft.audit.approved ? "Approved!" : `${partialDraft.audit.issues.length} fix(es) sent back`) : "Waiting to audit…"}</small></li>
        </ol>
        {partialDraft?.requirements && <div className="stats partial-stats">
          <div className="card stat"><span>Event</span><strong>{partialDraft.requirements.type}</strong><small>{partialDraft.requirements.date}</small></div>
          <div className="card stat"><span>Total budget</span><strong>{money(partialDraft.requirements.budget, partialDraft.requirements.currency)}</strong></div>
          <div className="card stat"><span>Guests</span><strong>{partialDraft.requirements.guests.toLocaleString()}</strong></div>
          <div className="card stat"><span>Tasks drafted</span><strong>{partialDraft.checklist ? partialDraft.checklist.items.length : "…"}</strong></div>
        </div>}
        {partialDraft?.overview && <div className="partial-overview"><h3>Overview</h3><p>{partialDraft.overview}</p></div>}
        <div className="partial-grid">
          <div className={`partial-card ${partialDraft?.budget ? "partial-ready" : "partial-pending"}`}>
            <h3>Budget allocation</h3>
            {partialDraft?.budget ? <ul className="bullets">{partialDraft.budget.categories.map(c => <li key={c.id}>{c.name}: <strong>{money(c.total, partialDraft.requirements?.currency ?? "INR")}</strong></li>)}</ul> : <p className="muted">Workhorse is calculating itemized splits…</p>}
          </div>
          <div className={`partial-card ${partialDraft?.schedule ? "partial-ready" : "partial-pending"}`}>
            <h3>Day-of schedule</h3>
            {partialDraft?.schedule ? <ul className="bullets">{partialDraft.schedule.items.slice(0, 6).map(s => <li key={s.id}><strong>{s.start.slice(11)}–{s.end.slice(11)}</strong> · {s.title}</li>)}</ul> : <p className="muted">Workhorse is building timeline slots…</p>}
          </div>
          <div className={`partial-card ${partialDraft?.checklist ? "partial-ready" : "partial-pending"}`}>
            <h3>Checklist &amp; vendors</h3>
            {partialDraft?.checklist ? <ul className="bullets">{partialDraft.checklist.items.slice(0, 6).map(t => <li key={t.id}>{t.title}</li>)}</ul> : <p className="muted">Waiting for schedule IDs…</p>}
          </div>
        </div>
        {partialDraft?.audit && !partialDraft.audit.approved && partialDraft.audit.issues.length > 0 && <div className="notice error">
          <strong>Devil’s Advocate flagged {partialDraft.audit.issues.length} issue(s) — sending back to Workhorse:</strong>
          <ul className="bullets">{partialDraft.audit.issues.slice(0, 3).map((issue, i) => <li key={i}>{issue.explanation}</li>)}</ul>
        </div>}
      </section>}
      {proposal && current && <section className="card panel voice-followup no-print"><h2>Review proposed changes</h2><PlanDiff before={current.plan} after={proposal.plan}/><div className="actions"><button className="button primary" onClick={accept}>Accept changes</button><button className="button outline" onClick={() => onCommand("cancel")}>Cancel</button></div></section>}
      {current ? <div className="voice-followup" inert={busy || !!proposal || !!confirm}><Dashboard key={current.id} event={current} busy={busy || !!proposal} tab={tab} setTab={setTab} activity={busy ? [] : visibleActivity}
        update={event => {
          const editionChanged = event.plan.version > current.plan.version;
          save(editionChanged && activity.length ? {...event, activity} : event);
          if (editionChanged) say("Your updated plan is saved. Say show budget or show risks to go over it.", "auditor");
        }}
        remove={() => {remove(current.id); navigate("events");}}
        replan={async request => {
          const plan = await run(request);
          if (plan) say(plan.status === "approved" ? "Checks passed! Give the proposal a look before applying it." :
            "I flagged a few details for review. Have a look at the proposal before applying it.", "auditor");
          return plan;
        }} cancel={cancelActiveWork}/></div>
      : screen === "events" ? <section className="saved-section no-print"><div className="voice-section-heading"><h2>Saved events</h2><span>{events.length} {events.length === 1 ? "plan" : "plans"}</span></div>
        {events.length ? <div className="voice-saved">{events.map(event => <button className="card saved" key={event.id} onClick={() => open(event)}><span className="tile"><CalendarDays size={18}/></span><span><strong>{event.name}</strong><small>{dateLabel(event.plan.requirements.date)} · {event.plan.requirements.guests} guests</small></span><ChevronRight size={17}/></button>)}</div> :
          <div className="card empty"><FolderOpen size={24}/><p>{ready ? "No saved plans yet." : "Opening your workspace…"}</p><button className="button primary" onClick={() => onCommand("plan an event")}>Start a plan</button></div>}
      </section> : <>
        {!draft && !busy && <section className="meet-crew no-print" aria-label="Meet the crew">
          <h2>Meet the crew</h2>
          {agentIds.map(id => <button key={id} data-agent={id} aria-pressed={speaker === id} className="crew-member" onClick={() => say(personas[id].introduction, id, true)}>
            <Mascot agent={id}/><span><strong>{personas[id].name}</strong><small>{personas[id].role}</small></span>
          </button>)}
        </section>}
        {!draft && !busy && !turns.length && <section className="voice-starters no-print" aria-label="Example voice commands"><div className="voice-section-heading"><h2>Try saying</h2></div><div className="starter-grid">
          {hints.map(([label, description], index) => <button className="starter" key={label} onClick={() => onCommand(label)}><span className={"starter-icon starter-" + index}>{index === 0 ? <Sparkles size={19}/> : index === 1 ? <FolderOpen size={19}/> : <Radio size={19}/>}</span><strong>{label}</strong><small>{description}</small><ArrowRight size={16}/></button>)}
        </div></section>}
        {draft && <section className="card panel voice-followup draft-panel no-print"><div className="voice-section-heading"><h2>Plan details</h2><button className="text-button" onClick={() => onCommand("cancel")}>Clear</button></div><div className="draft-fields">
          {fields.map(({label, value, icon: Icon}, index) =>
            <div className={value ? "field-filled" : index === nextField ? "field-next" : ""} key={label}><span><Icon size={14}/> {label}</span><strong key={value}>{value || (index === nextField ? "Your turn" : "Waiting")}</strong>{value && <Check size={15}/>}</div>)}</div>
          {quickAnswers.length > 0 && <div className="draft-answers" aria-label="Quick answers">{quickAnswers.map(answer =>
            <button className="button outline" key={answer} onClick={() => onCommand(answer)}>{answer}</button>)}</div>}
          {validRequirements(localDate()).safeParse(draft).success && <button className="button primary" disabled={busy} onClick={() => onCommand("generate")}><Sparkles size={16}/> Generate plan</button>}
        </section>}
        <details className="manual-plan no-print"><summary>Use the event form <ChevronDown size={16}/></summary><EventForm onGenerate={generate} busy={busy}/></details>
      </>}
      {turns.length > 0 && <details className="card panel voice-followup conversation no-print"><summary>Conversation <ChevronDown size={16}/></summary><div ref={transcript} className="conversation-turns">
        {turns.map((turn, index) => <div className={"conversation-turn " + turn.role} key={index + "-" + turn.text}><strong>{turn.role === "user" ? "You" : personas[turn.agent ?? "mastermind"].name}</strong><p>{turn.text}</p></div>)}
      </div></details>}
      <footer className="voice-footer no-print"><span><i/> {store.saving ? "Saving…" : ready ? "Database connected" : "Connecting to database"}</span><span>Microphone starts when you choose it.</span></footer>
    </main>
  </div>;
}
