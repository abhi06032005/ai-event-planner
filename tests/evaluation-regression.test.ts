import { describe, expect, it } from "vitest";
import { validatePlan } from "../lib/validation/plan";
import { PayloadTooLargeError, readBoundedJson } from "../lib/validation/request";
import { birthday, fixture } from "./fixtures";

describe("Event timing regression", () => {
  it("rejects setup finishing after the event start", () => {
    const plan = fixture({...birthday, start: "11:00", end: "12:00"});
    plan.schedule.items[0].end = birthday.date + "T11:15";
    expect(validatePlan(plan)).toContainEqual(expect.objectContaining({
      section: "schedule", affectedIds: ["activity-setup"],
      explanation: expect.stringContaining("finishes after the event starts"),
    }));
  });
  it("rejects early cleanup but allows cleanup at the exact end", () => {
    const plan = fixture({...birthday, start: "11:00", end: "12:00"});
    plan.schedule.items.push({
      id: "activity-cleanup", title: "Cleanup", phase: "cleanup", start: birthday.date + "T11:45",
      end: birthday.date + "T13:00", resource: "Storage", exclusive: true, dependencies: [],
      capacity: null, notes: "", locked: false,
    });
    expect(validatePlan(plan)).toContainEqual(expect.objectContaining({
      section: "schedule", affectedIds: ["activity-cleanup"],
      explanation: expect.stringContaining("starts before the event ends"),
    }));
    plan.schedule.items[2].start = birthday.date + "T12:00";
    expect(validatePlan(plan)).toEqual([]);
  });
  it("rejects a schedule containing only setup", () => {
    const plan = fixture();
    plan.schedule.items.pop();
    expect(validatePlan(plan)).toContainEqual(expect.objectContaining({
      section: "schedule", explanation: expect.stringContaining("no main event activities"),
    }));
  });
});

describe("Bounded JSON parsing", () => {
  const request = (body: string, headers?: HeadersInit) =>
    new Request("https://example.test", {method: "POST", body, headers});
  it("accepts multilingual JSON and counts UTF-8 bytes", async () => {
    const body = JSON.stringify({message: "नमस्ते"});
    const size = new TextEncoder().encode(body).byteLength;
    await expect(readBoundedJson(request(body), size)).resolves.toEqual({message: "नमस्ते"});
    await expect(readBoundedJson(request(body), size - 1)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });
  it("rejects oversized declared length", async () => {
    await expect(readBoundedJson(request("{}", {"content-length": "100"}), 10)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });
  it("rejects oversized bodies without a declared length", async () => {
    await expect(readBoundedJson(request(JSON.stringify({message: "a".repeat(100)})), 32)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });
  it("rejects malformed JSON and releases the stream lock", async () => {
    const input = request("{");
    await expect(readBoundedJson(input, 100)).rejects.toBeInstanceOf(SyntaxError);
    expect(input.body?.locked).toBe(false);
  });
});
