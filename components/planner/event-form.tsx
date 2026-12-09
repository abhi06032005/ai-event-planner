"use client";

import { ArrowRight, CalendarDays, ChevronDown, MapPin, Sparkles } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { currencies, eventTypes, localDate, toMinor } from "@/lib/utils/format";
import { EventRequirements, validRequirements, type Requirements } from "@/lib/schemas/plan";

const questions: Partial<Record<typeof eventTypes[number], string>> = {
  Wedding: "Which ceremonies, photography and accommodation should we plan for?",
  Birthday: "Do you need a cake, entertainment or decorations?",
  "Corporate event": "Do you need presentations, breakout sessions or team activities?",
  Conference: "How many speakers, tracks and registration desks are needed?",
  Hackathon: "What are your internet, mentor, judging and prize needs?",
  "College festival": "Which performances, stalls or competitions are planned?",
  "Custom event": "What makes this event unique?",
};

function offsetDate(days: number) {
  const base = Date.parse(localDate());
  return new Date(base + days * 86_400_000).toISOString().slice(0, 10);
}

const presets = [
  {label: "Sample: Birthday", type: "Birthday" as const, days: 14, currency: "INR", budget: "50000", guests: "100", name: "Garden Birthday", location: "Pune", details: "Catering, birthday cake, acoustic music, and evening lighting"},
  {label: "Sample: Hackathon", type: "Hackathon" as const, days: 21, currency: "INR", budget: "65000", guests: "60", name: "Campus AI Hackathon", location: "Bengaluru", details: "High-speed Wi-Fi, mentoring desks, judging panel, and prizes"},
  {label: "Sample: Conference", type: "Conference" as const, days: 30, currency: "USD", budget: "15000", guests: "150", name: "Product Summit", location: "Austin", details: "Keynote stage, registration desk, AV, and networking lunch"},
] as const;

export function EventForm({onGenerate, busy}: {onGenerate: (requirements: Requirements) => void; busy: boolean}) {
  const [type, setType] = useState<typeof eventTypes[number] | "">("");
  const [errors, setErrors] = useState<string[]>([]);
  const formRef = useRef<HTMLFormElement>(null);
  function applyPreset(preset: typeof presets[number]) {
    setType(preset.type);
    setErrors([]);
    requestAnimationFrame(() => {
      const form = formRef.current;
      if (!form) return;
      const set = (field: string, value: string) => {
        const element = form.elements.namedItem(field) as HTMLInputElement | HTMLSelectElement | null;
        if (element) element.value = value;
      };
      set("date", offsetDate(preset.days));
      set("currency", preset.currency);
      set("budget", preset.budget);
      set("guests", preset.guests);
      set("name", preset.name);
      set("location", preset.location);
      set("details", preset.details);
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    const result = validRequirements(localDate()).safeParse({
      type, date: get("date"), budget: toMinor(get("budget")), guests: Number(get("guests")),
      name: get("name"), location: get("location"), currency: get("currency"), start: get("start"),
      end: get("end"), setting: get("setting"), priorities: get("priorities"), dietary: get("dietary"),
      accessibility: get("accessibility"), instructions: get("instructions"), details: get("details"),
    });
    if (!result.success) {
      setErrors(result.error.issues.map(issue => issue.message));
      return;
    }
    setErrors([]);
    onGenerate(EventRequirements.parse(result.data));
  }
  return <section id="planner" className="card form-card">
    <div className="section-heading"><div className="tile"><CalendarDays size={20}/></div><div><h2>Event details</h2><p>Tell us what you’re planning. We’ll take it from there.</p></div></div>
    <div className="preset-row" aria-label="Quick event templates">
      {presets.map(preset => <button type="button" key={preset.label} className="button outline preset-chip" disabled={busy} onClick={() => applyPreset(preset)}>{preset.label}</button>)}
    </div>
    <form ref={formRef} onSubmit={submit} noValidate>
      {errors.length > 0 && <ul className="notice error" role="alert">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
      <div className="fields">
        <label>Event type <span>*</span><select value={type} onChange={e => setType(e.target.value as typeof type)} required><option value="">Select event type</option>{eventTypes.map(item => <option key={item}>{item}</option>)}</select></label>
        <label>Event date <span>*</span><input type="date" name="date" min={localDate()} required/></label>
        <label>Total budget <span>*</span><div className="budget-field"><select aria-label="Currency" name="currency" defaultValue="INR">{currencies.map(item => <option key={item}>{item}</option>)}</select><input aria-label="Budget amount" name="budget" inputMode="decimal" placeholder="50,000" required/></div></label>
        <label>Guest count <span>*</span><input name="guests" type="number" min={1} placeholder="100" required/></label>
        <label>Event name <small>Optional</small><input name="name" maxLength={100} placeholder="e.g. The Garden Party"/></label>
        <label>Location <small>Optional</small><div className="input-icon"><MapPin size={15}/><input name="location" maxLength={160} placeholder="City or venue"/></div></label>
      </div>
      {type && <label className="type-details">{type} details <small>Optional</small><input key={type} name="details" maxLength={600} placeholder={questions[type]}/></label>}
      <details className="advanced"><summary>Additional preferences <ChevronDown size={16}/></summary><div className="fields">
        <label>Start time<input type="time" name="start"/></label><label>End time<input type="time" name="end"/></label>
        <label>Venue setting<select name="setting"><option value="">Any setting</option><option value="indoor">Indoor</option><option value="outdoor">Outdoor</option></select></label>
        <label>Priorities<input name="priorities" maxLength={600} placeholder="e.g. Food, photography"/></label>
        <label>Dietary requirements<input name="dietary" maxLength={600} placeholder="e.g. Vegetarian and gluten-free"/></label>
        <label>Accessibility requirements<input name="accessibility" maxLength={600} placeholder="e.g. Step-free access"/></label>
        <label className="full">Special instructions<textarea name="instructions" maxLength={1000} rows={2}/></label>
      </div></details>
      <button className="button primary generate" disabled={busy}><Sparkles size={18}/>{busy ? "Generating your plan…" : "Generate Event Plan"}<ArrowRight size={18}/></button>
    </form>
  </section>;
}

