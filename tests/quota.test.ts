import { afterEach, expect, it, vi } from "vitest";
import { takeGeminiSlot } from "../lib/agents/quota";

const state = globalThis as typeof globalThis & {eventPilotQuota?: {starts: number[]; day: string; used: number}};
afterEach(() => {vi.unstubAllEnvs(); delete state.eventPilotQuota;});

it("blocks calls above a configured daily budget", async () => {
  vi.stubEnv("GEMINI_REQUESTS_PER_DAY", "1");
  const signal = new AbortController().signal;
  await takeGeminiSlot(signal);
  await expect(takeGeminiSlot(signal)).rejects.toThrow("daily Gemini budget");
});

it("reports when the rolling minute is full and honors cancellation", async () => {
  vi.stubEnv("GEMINI_REQUESTS_PER_MINUTE", "1");
  const controller = new AbortController();
  await takeGeminiSlot(controller.signal);
  const onWait = vi.fn();
  const pending = takeGeminiSlot(controller.signal, onWait);
  controller.abort();
  await expect(pending).rejects.toMatchObject({name: "AbortError"});
  expect(onWait).toHaveBeenCalledOnce();
});

