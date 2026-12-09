import type { NextRequest } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/auth/session";
import { gemini, PlanningError } from "@/lib/agents/gemini";
import { groqPlannerModel } from "@/lib/agents/groq-model";
import { runPlanner } from "@/lib/orchestration/planner";
import { GenerateRequest, ReplanRequest, validRequirements, type Activity, type StreamEvent } from "@/lib/schemas/plan";

export const runtime = "nodejs";
export const maxDuration = 300;
const limit = 384_000;
const active = new Set<string>();
const recent = new Map<string, number[]>();
const minute = 60_000;
function error(message: string, status: number) { return Response.json({message}, {status}); }

async function readPayload(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("Missing request body.");
  let size = 0;
  let content = "";
  const decoder = new TextDecoder();
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new RangeError("The plan request is too large.");
    }
    content += decoder.decode(value, {stream: true});
  }
  return JSON.parse(content + decoder.decode());
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || URL.parse(origin)?.host !== request.headers.get("host")) return error("Use the EventPilot AI workspace to generate plans.", 403);
  if (!(await readSession(request.cookies.get(SESSION_COOKIE)?.value))) return error("Sign in to generate an event plan.", 401);
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!groqKey && !key) return error("Gemini isn’t configured. Set GEMINI_API_KEY or GROQ_API_KEY on the server and try again.", 503);

  let payload: unknown;
  try { payload = await readPayload(request); }
  catch (cause) { return cause instanceof RangeError ? error(cause.message, 413) : error("Send valid JSON to generate a plan.", 400); }
  const generate = GenerateRequest.safeParse(payload);
  const replan = ReplanRequest.safeParse(payload);
  if (!generate.success && !replan.success) return error("Check the event requirements or replan request.", 400);
  const today = generate.success ? generate.data.today : replan.data!.today;
  if (Math.abs(Date.parse(today) - Date.parse(new Date().toISOString().slice(0, 10))) > 86_400_000) return error("Check your device’s date before generating a plan.", 400);
  const requirements = generate.success ? generate.data.requirements : replan.data!.previous.requirements;
  if (generate.success) {
    const validated = validRequirements(today).safeParse(requirements);
    if (!validated.success) return error(validated.error.issues[0].message, 400);
  }

  const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  for (const [client, attempts] of recent) if (attempts.every(attempt => now - attempt >= minute)) recent.delete(client);
  const attempts = (recent.get(ip) ?? []).filter(attempt => now - attempt < minute);
  if (active.has(ip) || active.size >= 8 || recent.size >= 500 || attempts.length >= 6) return error("Too many planning requests. Wait a moment and try again.", 429);
  active.add(ip);
  recent.set(ip, [...attempts, now]);

  const cancel = new AbortController();
  const deadline = AbortSignal.timeout(270_000);
  const signal = AbortSignal.any([request.signal, cancel.signal, deadline]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let lastAgent: Activity["agent"] = "mastermind";
      const send = (event: StreamEvent) => {
        if (!cancel.signal.aborted && !request.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      try {
        let lastQuotaNote = 0;
        const geminiFallback = key
          ? gemini(key, process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite", signal, () => {
              if (Date.now() - lastQuotaNote < 1000) return;
              lastQuotaNote = Date.now();
              send({type: "activity", activity: {agent: lastAgent, status: "waiting", kind: "workflow", at: new Date().toISOString(),
                message: "Waiting for the next Gemini request slot to stay within the configured quota."}});
            })
          : undefined;
        const model = groqKey
          ? groqPlannerModel(groqKey, process.env.GROQ_CHAT_MODEL?.trim() || "openai/gpt-oss-120b", signal, geminiFallback)
          : geminiFallback!;
        const plan = await runPlanner(model, {requirements, today, replan: replan.data}, activity => {
          lastAgent = activity.agent;
          send({type: "activity", activity});
        }, signal, partial => send({type: "partial", partial}));
        send({type: "result", plan});
      } catch (cause) {
        if (!signal.aborted && !(cause instanceof PlanningError)) console.error("Planning failed", cause instanceof Error ? cause.name : "Unknown error");
        const message = deadline.aborted ? "Planning exceeded the time limit. Please try again." :
          cause instanceof PlanningError ? cause.message : "Planning could not be completed. Please try again.";
        send({type: "activity", activity: {agent: lastAgent, status: "failed", kind: "workflow", at: new Date().toISOString(), message}});
        send({type: "error", message});
      } finally {
        active.delete(ip);
        if (!cancel.signal.aborted) controller.close();
        cancel.abort();
      }
    },
    cancel() { cancel.abort(); },
  });
  return new Response(stream, {headers: {"Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"}});
}

