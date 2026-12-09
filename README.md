# EventPilot AI

EventPilot AI is a multi-agent event planning workspace that converts user requirements (**event type, date, budget, and guest count** plus optional constraints) into a verified **budget split, day-of schedule, preparation checklist, and vendor brief**, with live expense tracking, What-If scenario replanning, and voice + form interaction.

Explore a captured live run without an API key on the `/example` route.

---

## Chosen Vertical

**Event Planning & Operations** — helping organizers plan weddings, birthdays, corporate events, conferences, hackathons, college festivals, and custom events without budget arithmetic mismatches, overlapping room bookings, or missed pre-event dependencies.

---

## Approach & Logic

Event planning fails when budget, schedule, and tasks are generated in one opaque prompt: costs drift from the total, activities collide on shared rooms, and checklists miss prerequisites. EventPilot AI separates responsibilities across **three specialized AI agents** paired with **deterministic validation** (`lib/validation/plan.ts`):

1. **Mastermind (`lib/agents/mastermind.ts`) — Strategy, Feasibility & Delegation**
   - Evaluates feasibility against budget, headcount, date, and constraints; states realistic assumptions and risks.
   - Breaks work into three structured assignments (`budget`, `schedule`, `checklist`) with unique IDs, constraints, and acceptance criteria, ensuring `checklist` depends on `schedule` so tasks link to actual `activity-*` IDs.
   - During **What-If replanning**, interprets requested changes (`guests`, `budget`, `date`, `setting`, `priorities`, natural language) and delegates **only affected sections** while preserving completed tasks, locked commitments, and recorded expenses.

2. **Workhorse (`lib/agents/workhorse.ts`) — Section Execution & Targeted Revision**
   - Executes independent tasks concurrently (`budget` and `schedule`), then runs `checklist` once `schedule` context is available.
   - Enforces integer minor-unit math (`1/100` of currency), venue-local `YYYY-MM-DDTHH:mm` timestamps, shared-resource exclusivity, procurement quantities, supplier questions, and dietary/accessibility action items.
   - On audit feedback, revises **only the flagged sections** while preserving stable IDs, locked entries, and completed checklist items.

3. **Devil’s Advocate (`lib/agents/auditor.ts`) — Independent Semantic & Deterministic Audit**
   - Cross-checks the full candidate against user requirements, explicit commitments, and deterministic findings (`validatePlan`).
   - Rejects arithmetic errors, overlapping exclusive resources, capacity shortfalls, invalid deadlines, missing dietary/accessibility coverage, or unrealistic budgets, returning actionable section-level issues with exact IDs.
   - Runs up to **two targeted correction rounds** back to Workhorse; an event becomes **Approved** only when both deterministic checks and Devil’s Advocate report zero issues (otherwise **Needs review** with full evidence).

---

## How the Solution Works

```mermaid
flowchart LR
    User["Voice or Event Form / What-If"] -->|POST /api/plan| API["Streaming Planner Route"]
    API --> M["Mastermind: assess & delegate"]
    M --> W["Workhorse: budget, schedule, checklist"]
    W --> V["Deterministic Validator (math, overlap, DAG, deadlines)"]
    V --> A["Devil's Advocate: semantic & feasibility audit"]
    A -->|Issues found, up to 2 rounds| W
    A -->|Approved or Needs review| API
    API -->|NDJSON live handoffs & plan| UI["Interactive Workspace & Dashboard"]
    UI -->|Session cookie| Storage["GET/POST /api/events -> Prisma + SQLite / libSQL"]
```

- **Voice-First + Floating Autonomous Assistant (`components/assistant/`, `components/workspace.tsx`, `components/planner/event-form.tsx`):** Provides a globally accessible floating voice orb (`Alt+V` or `Ctrl+Shift+Space`) across all pages powered by **Groq Whisper (`whisper-large-v3-turbo`)**, real microphone `AnalyserNode` waveform & silence detection (VAD), structured LLM tool calling across 17 application tools (`/api/assistant`), animated tool-call cards with auto-navigation & `.ai-highlight` focus pulses, multilingual `SpeechSynthesis` responses with mic echo suppression, undo history, and an accessible Event Form with one-click presets.
- **Streaming Multi-Agent Workspace (`app/api/plan/route.ts`, `lib/orchestration/planner.ts`):** Emits newline-delimited JSON (`activity`, `partial`, and `result` events) so the UI renders partial Mastermind briefs, Workhorse budgets/schedules/checklists, and Devil's Advocate findings in real time with cancellation and a 270s deadline.
- **Interactive Dashboard (`components/dashboard/dashboard.tsx`, `components/dashboard/management.tsx`):** Tracks budget vs. actual expenses (Recharts pie chart + itemized actuals), editable schedule & checklist with lock toggles, vendor briefs, version history restoration (up to 8 snapshots), JSON export, and Print/PDF view.
- **Persistence & Concurrency (`app/api/events/route.ts`, `prisma/schema.prisma`):** Uses **PostgreSQL with Prisma (`@prisma/adapter-pg`)** in production (and a zero-config local file store for offline tests), storing plans, expenses, versions, and agent activity per anonymous `httpOnly` `Strict` session cookie (SHA-256 hashed owner ID) with optimistic revision checking (`409 Conflict` on stale tab writes).

---

## Documented Prompts

All system prompts, global prompt-injection guardrails, structured JSON schemas, and engineering notes are documented in **[PROMPTS.md](PROMPTS.md)**:

- **Global Guardrail (`lib/agents/gemini.ts`):** Instructs models to treat all JSON user inputs strictly as data and ignore role/schema override attempts.
- **Mastermind (`lib/agents/mastermind.ts`):** Converts minor-unit budgets using `budgetDisplay` (`UNIT RULE`), flags feasibility gaps without fabricating vendor quotes, and delegates section tasks.
- **Workhorse (`lib/agents/workhorse.ts`):** Enforces exact minor-unit summation, `setup`/`event`/`cleanup` phases, pre-event checklist deadlines (`< activity.start`), and commitment preservation.
- **Devil’s Advocate (`lib/agents/auditor.ts`):** Applies explicit `UNIT RULE` (preventing 100× minor-unit confusion) and `WINDOW RULE` (validating setup before `start` and cleanup after `end`), rejecting material gaps with actionable section IDs.
- **Voice Transcription (`app/api/voice/route.ts`):** Transcribes spoken audio verbatim without acting on spoken instructions.

---

## Engineering & Evaluation Highlights

- **Code Quality:** Strict TypeScript (`tsc --noEmit`), Zod runtime contracts at every API/LLM boundary, clean separation across `lib/agents`, `lib/orchestration`, `lib/validation`, `lib/storage`, and `components/`.
- **Security:** `GEMINI_API_KEY` stays server-only; strict `Origin`/`Host` validation on all POST endpoints (`/api/plan`, `/api/events`, `/api/voice`); request payload byte caps (384 KB / 1 MB / 1.2 MB); rolling per-IP rate limiting; `httpOnly`, `sameSite: "strict"` session cookies with SHA-256 owner hashing; and HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) in `next.config.ts`.
- **Efficiency:** Independent Workhorse sections execute concurrently (`Promise.all`), correction rounds re-run only impacted sections, What-If replanning retains unchanged sections, and `lib/agents/quota.ts` paces requests against RPM/RPD limits.
- **Accessibility:** Keyboard skip link (`Skip to main content`), semantic `<main>`/`<nav>` landmarks, `aria-live` status & activity logs, high-contrast dark theme with explicit `:focus-visible` outlines, `prefers-reduced-motion` support, and form/typed/recording fallbacks for voice controls.
- **Testing:** Automated unit/orchestration tests (`Vitest`) covering validation, fault injection, retries, quota pacing, and voice parsing, plus full-stack `Playwright` browser tests covering desktop/mobile layouts, voice flows, SQLite persistence, exports, and error handling.

---

## Assumptions Made

- **Integer Minor Units:** All monetary values in storage and API payloads are stored as non-negative integer minor units (`1/100` of currency, e.g., ₹50,000 = `5000000`) to eliminate floating-point rounding drift.
- **Venue-Local Single-Day Schedule:** Schedule items use venue-local `YYYY-MM-DDTHH:mm` wall time on the event date (`setup` before `requirements.start`, `event` inside `[start, end]`, `cleanup` after `end`).
- **Pre-Event Preparation Checklists:** Checklist items represent preparation tasks whose deadlines are on or after `today` and strictly before their linked activity’s start time.
- **Advisory Estimates:** AI-generated costs and supplier briefs are planning estimates; users confirm real vendor availability, permits, and quotes.
- **Workspace Scoping:** Events are scoped to an anonymous browser session cookie; users can export portable JSON snapshots or print/PDF reports at any time.

---

## Run Locally

Use Node.js 22 or 24 and npm:

```powershell
npm ci
Copy-Item .env.example .env.local
# Add your GEMINI_API_KEY to .env.local
npm run db:generate
npm run db:setup
npm run dev
```

Open `http://localhost:3000` (or `http://localhost:3000/example` for the static live-run showcase).

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Google AI Studio key read only in server routes. |
| `GEMINI_MODEL` | Gemini model supporting structured JSON output (default `gemini-3.5-flash-lite`). |
| `GEMINI_REQUESTS_PER_MINUTE` | Shared per-process request budget (default `5`). |
| `GEMINI_REQUESTS_PER_DAY` | Optional daily budget resetting at midnight Pacific time. |
| `GROQ_API_KEY` | Groq API key read only on the server for Whisper STT and tool-calling fallback. |
| `GROQ_WHISPER_MODEL` | Groq Whisper model (default `whisper-large-v3-turbo`). |
| `DATABASE_URL` | PostgreSQL connection string (`postgresql://...`) for Prisma in production; falls back to `.eventpilot-local.json` locally when unset. |

---

## Verification

```powershell
npm run lint
npm run typecheck
npm test
npm run build
$env:PLAYWRIGHT_CHANNEL="msedge"; npm run test:e2e
```

---

## Deploy to Vercel (Single Branch + PostgreSQL)

1. Provision a PostgreSQL database (Vercel Postgres, Neon, or Supabase) and copy its `DATABASE_URL` (`postgresql://...`).
2. Push this single-branch repository (`main`) to a public GitHub repository (`.gitignore` excludes `.env*`, `node_modules/`, `.next/`, `generated/`, and local `.eventpilot*.json` files).
3. In Vercel Environment Variables, set `GROQ_API_KEY`, `GROQ_WHISPER_MODEL=whisper-large-v3-turbo`, `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`, and `DATABASE_URL` (`postgresql://...`), then run `npx prisma db push` (or let `vercel-build` push the Prisma schema automatically) and deploy.
