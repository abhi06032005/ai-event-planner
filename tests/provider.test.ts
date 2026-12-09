import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const { generateContent } = vi.hoisted(() => ({generateContent: vi.fn()}));
vi.mock("@google/genai", () => ({GoogleGenAI: class {models = {generateContent};}}));
vi.mock("../lib/agents/quota", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/agents/quota")>(),
  takeGeminiSlot: vi.fn(),
}));
import { gemini } from "../lib/agents/gemini";

const schema = z.object({answer: z.string()});
const model = (signal = new AbortController().signal) => gemini("local-test-credential", "test-model", signal);
afterEach(() => generateContent.mockReset());

describe("Gemini transport handling", () => {
  it("retries malformed JSON once and validates the recovered result", async () => {
    generateContent.mockResolvedValueOnce({text: "invalid json"}).mockResolvedValueOnce({text: '{"answer":"ready"}'});
    await expect(model()("test", {}, schema)).resolves.toEqual({answer: "ready"});
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid fields after the retry", async () => {
    generateContent.mockResolvedValue({text: '{"answer":42}'});
    await expect(model()("test", {}, schema)).rejects.toThrow("invalid plan response");
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("sends a simpler decoding schema while enforcing numeric and list bounds locally", async () => {
    generateContent.mockResolvedValueOnce({text: '{"items":[999]}'}).mockResolvedValueOnce({text: '{"items":[1]}'});
    const bounded = z.object({items: z.array(z.number().int().max(20)).max(2)});
    await expect(model()("test", {}, bounded)).resolves.toEqual({items: [1]});
    const jsonSchema = generateContent.mock.calls[0][0].config.responseJsonSchema;
    expect(jsonSchema.properties.items).not.toHaveProperty("maxItems");
    expect(jsonSchema.properties.items.items).not.toHaveProperty("maximum");
  });

  it.each([
    [{status: 429}, "rate limited"],
    [Object.assign(new Error("API_KEY_INVALID"), {status: 400}), "API key"],
    [new Error("provider timed out"), "too long"],
  ])("surfaces Gemini error %s without repeating the request", async (error, message) => {
    generateContent.mockRejectedValue(error);
    await expect(model()("test", {}, schema)).rejects.toThrow(message);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("honors cancellation before issuing a model request", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(model(controller.signal)("test", {}, schema)).rejects.toMatchObject({name: "AbortError"});
    expect(generateContent).not.toHaveBeenCalled();
  });
});

