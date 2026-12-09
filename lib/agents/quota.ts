import { setTimeout as wait } from "node:timers/promises";

const shared = globalThis as typeof globalThis & {eventPilotQuota?: {starts: number[]; day: string; used: number}};
const pacific = new Intl.DateTimeFormat("en-CA", {timeZone: "America/Los_Angeles", dateStyle: "short"});

export class LocalQuotaError extends Error {}

function minimum(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function tryTakeGeminiSlot(): boolean {
  const perMinute = minimum(process.env.GEMINI_REQUESTS_PER_MINUTE, 5);
  const perDay = minimum(process.env.GEMINI_REQUESTS_PER_DAY, Infinity);
  const state = shared.eventPilotQuota ??= {starts: [], day: "", used: 0};
  const now = Date.now();
  const day = pacific.format(now);
  if (day !== state.day) {state.day = day; state.used = 0;}
  if (state.used >= perDay) return false;
  state.starts = state.starts.filter(start => now - start < 60_000);
  if (state.starts.length >= perMinute) return false;
  state.starts.push(now);
  state.used++;
  return true;
}

export async function takeGeminiSlot(signal: AbortSignal, onWait?: () => void) {
  const perMinute = minimum(process.env.GEMINI_REQUESTS_PER_MINUTE, 5);
  const perDay = minimum(process.env.GEMINI_REQUESTS_PER_DAY, Infinity);
  const state = shared.eventPilotQuota ??= {starts: [], day: "", used: 0};
  let announced = false;
  while (true) {
    signal.throwIfAborted();
    const now = Date.now();
    const day = pacific.format(now);
    if (day !== state.day) {state.day = day; state.used = 0;}
    if (state.used >= perDay) throw new LocalQuotaError("EventPilot reached its configured daily Gemini budget. Try again after midnight Pacific time.");
    state.starts = state.starts.filter(start => now - start < 60_000);
    if (state.starts.length < perMinute) {
      state.starts.push(now);
      state.used++;
      return;
    }
    if (!announced) {onWait?.(); announced = true;}
    await wait(Math.max(10, state.starts[0] + 60_000 - now), undefined, {signal});
  }
}

