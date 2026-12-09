import { readSession, SESSION_COOKIE } from "@/lib/auth/session";
import { type NextRequest } from "next/server";
import { AssistantRequest, planAssistantAction } from "@/lib/assistant/engine";

import { PayloadTooLargeError, readBoundedJson } from "@/lib/validation/request";

export const runtime = "nodejs";
export const maxDuration = 30;
const recent = new Map<string, number[]>();
const respond = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "no-store"}});

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || URL.parse(origin)?.host !== request.headers.get("host")) {
    return respond({message: "Use the EventPilot AI workspace to run assistant commands."}, 403);
  }

  if (!(await readSession(request.cookies.get(SESSION_COOKIE)?.value))) return respond({message: "Sign in to use the assistant."}, 401);
  const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  for (const [client, times] of recent) if (times.every(time => now - time >= 60_000)) recent.delete(client);
  const times = (recent.get(ip) ?? []).filter(time => now - time < 60_000);
  if (times.length >= 25 || recent.size >= 500) {
    return respond({message: "Too many assistant requests. Wait a moment and try again."}, 429);
  }
  recent.set(ip, [...times, now]);

  let payload: unknown;
  try {
    payload = await readBoundedJson(request, 384_000);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return respond({message: "The assistant request is too large."}, 413);
    return respond({message: "Send valid JSON for assistant commands."}, 400);
  }

  const parsed = AssistantRequest.safeParse(payload);
  if (!parsed.success) {
    return respond({message: "Invalid assistant command or context."}, 400);
  }

  const timeout = AbortSignal.timeout(20_000);
  const signal = AbortSignal.any([request.signal, timeout]);
  try {
    const result = await planAssistantAction(parsed.data, signal);
    return respond(result);
  } catch (error) {
    const message = timeout.aborted
      ? "The assistant took too long to respond. Please try again."
      : "Unable to process that request right now. Please try again.";
    if (!signal.aborted) console.warn("Assistant routing failed", error instanceof Error ? error.name : "Unknown error");
    return respond({message}, 502);
  }
}
