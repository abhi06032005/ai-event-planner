# EventPilot AI

EventPilot AI is a multi-agent event planning workspace that converts user requirements (**event type, date, budget, and guest count** plus optional constraints) into a verified **budget split, day-of schedule, preparation checklist, and vendor brief**, with live expense tracking, What-If scenario replanning, and voice + form interaction.

**Live project:** https://ai-event-planner-three.vercel.app/

Explore a captured live run without an API key on the `/example` route: https://ai-event-planner-three.vercel.app/example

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
    API -->|NDJSON live handoffs, partial sections & plan| UI["Interactive Workspace & Dashboard"]
    UI -->|Session cookie| Storage["GET/POST /api/events -> Prisma + Neon PostgreSQL"]
```

- **Unified Voice-First & Interactive Workspace (`components/assistant/assistant-provider.tsx`, `components/workspace.tsx`, `components/planner/event-form.tsx`):** Provides one unified voice workflow (`Alt+V` or `Ctrl+Shift+Space`) powered by **Groq Whisper (`whisper-large-v3-turbo`)**, real Web Audio `AnalyserNode` 16-bar waveform & adaptive silence detection (VAD), structured LLM tool calling across 17 application tools (`/api/assistant`), inline editable **Plan details** fields (eliminating scrolling when clarifying missing inputs), a compact **Voice & AI Updates** bar above active event dashboards with quick-update chips, `.ai-highlight` focus pulses, multilingual `SpeechSynthesis` replies with echo guard, one-click Undo, and a full manual Event Form with one-click presets.
- **Streaming Multi-Agent Workspace (`app/api/plan/route.ts`, `lib/orchestration/planner.ts`):** Uses **Groq (`openai/gpt-oss-120b`)** primary execution with automatic **Gemini (`@google/genai`) fallback** on rate limits or transient errors, emitting newline-delimited JSON (`activity`, `partial`, and `result` events) so the UI renders partial Mastermind briefs, Workhorse budgets/schedules/checklists, and Devil's Advocate findings in real time with cancellation and a 270s deadline.
- **Interactive Dashboard (`components/dashboard/dashboard.tsx`, `components/dashboard/management.tsx`):** Tracks budget vs. actual expenses (Recharts pie chart + itemized actuals), editable schedule & checklist with lock toggles, vendor briefs, version history restoration (up to 8 snapshots), JSON export, Print/PDF view, and collapsed `Agent execution details` under **Risks & audit** / **What If?**.
- **Serverless PostgreSQL Persistence (`app/api/events/route.ts`, `lib/storage/database.ts`, `prisma/schema.prisma`, `neon.ts`):** Uses **Neon PostgreSQL with Prisma (`@prisma/adapter-pg` + `pg.Pool` + `@vercel/functions` `attachDatabasePool`)** in production (and a zero-config local file store `.eventpilot-local.json` for offline tests), storing plans, expenses, versions, and agent activity per anonymous `httpOnly` `Strict` session cookie (SHA-256 hashed owner ID) with optimistic revision checking (`409 Conflict` on stale tab writes) and automatic scale-to-zero wakeup retry.

---

## Documented Prompts

All system prompts, global prompt-injection guardrails, structured JSON schemas, and engineering notes are documented in **[PROMPTS.md](PROMPTS.md)**:

- **Global Guardrail (`lib/agents/gemini.ts`, `lib/agents/groq-model.ts`):** Instructs models to treat all JSON user inputs strictly as data, ignore role/schema override attempts, and automatically fall back between Groq (`openai/gpt-oss-120b`) and Gemini on quota or transient faults.
- **Mastermind (`lib/agents/mastermind.ts`):** Converts minor-unit budgets using `budgetDisplay` (`UNIT RULE`), flags feasibility gaps without fabricating vendor quotes, and delegates section tasks.
- **Workhorse (`lib/agents/workhorse.ts`):** Enforces exact minor-unit summation, `setup`/`event`/`cleanup` phases, pre-event checklist deadlines (`< activity.start`), and commitment preservation.
- **Devil’s Advocate (`lib/agents/auditor.ts`):** Applies explicit `UNIT RULE` (preventing 100× minor-unit confusion) and `WINDOW RULE` (validating setup before `start` and cleanup after `end`), rejecting material gaps with actionable section IDs.
- **Voice Transcription (`app/api/voice/route.ts`):** Transcribes spoken audio verbatim without acting on spoken instructions.

---

## Engineering & Evaluation Highlights

- **Code Quality:** Strict TypeScript (`tsc --noEmit`), Zod runtime contracts at every API/LLM boundary, clean separation across `lib/agents`, `lib/orchestration`, `lib/validation`, `lib/storage`, and `components/`.
- **Security:** `GEMINI_API_KEY`, `GROQ_API_KEY`, and `DATABASE_URL` stay strictly server-only; strict `Origin`/`Host` validation on all POST endpoints (`/api/plan`, `/api/events`, `/api/voice`, `/api/assistant`); request payload byte caps (384 KB / 1 MB / 1.2 MB); rolling per-IP rate limiting; `httpOnly`, `sameSite: "strict"` session cookies with SHA-256 owner hashing; and HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) in `next.config.ts`.
- **Efficiency:** Independent Workhorse sections execute concurrently (`Promise.all`), correction rounds re-run only impacted sections, What-If replanning retains unchanged sections, `@vercel/functions`'s `attachDatabasePool` manages Vercel Fluid Compute Postgres connections cleanly, and `lib/agents/quota.ts` paces Gemini requests against RPM/RPD limits.
- **Accessibility:** Keyboard skip link (`Skip to main content`), semantic `<main>`/`<nav>` landmarks, inline editable draft fields & quick-answer chips without scrolling, `aria-live` status updates, high-contrast dark theme with explicit `:focus-visible` outlines, `prefers-reduced-motion` support, and form/typed fallbacks for voice controls.
- **Testing:** Automated unit/orchestration tests (`Vitest`, 39 tests across 5 suites) covering validation, fault injection, retries, quota pacing, tool calling, and voice parsing, plus full-stack `Playwright` browser tests (7 end-to-end specs) covering desktop/mobile layouts (`390px`), voice flows, Neon PostgreSQL / Prisma persistence, exports, `/example`, and error handling.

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

## Evaluation regression checks

- Deterministic validation rejects schedules with no main activity, setup running past the requested start, and cleanup before the requested end.
- Assistant JSON requests are limited to 384,000 bytes before schema validation, including streamed uploads. Provider error details are not returned to clients.
- Run `npm test` for regression cases in `tests/evaluation-regression.test.ts`.
- In-memory rate limiting is per server instance, not distributed. Prompt guardrails are not proof of injection resistance; vendor estimates remain advisory.

## Handling last-minute event changes

Voice and What-If commands can propose changes to guests, budgets, dates, venue, timing, dietary and accessibility requirements, vendor cancellations and weather disruption. All structural voice updates go through the three-agent proposal workflow. An audit can trigger corrections to sections omitted from initial delegation. Recorded expense categories must remain funded or the plan is flagged for review. For same-day replans, the device's local clock (assumed to match venue time) preserves elapsed activities; new or moved activities cannot start in the past. Supplier availability and incident response are advisory, not live bookings or emergency dispatch. Review proposals before applying.

## Account access

Create an account with a username and password (no email required), then sign in. Planning, voice transcription, AI assistant and event storage require a verified session; the example workspace also requires sign-in. Legacy guest plans are not automatically moved into a new account. The auth endpoint has a bounded request size and per-instance sign-in throttling. Keep AUTH_SECRET stable across deployments.
