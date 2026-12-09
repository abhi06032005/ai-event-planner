import { z } from "zod";

const GROQ_TRANSCRIPTION_URL = "https://api.groq.com/openai/v1/audio/transcriptions";

const groqResponse = z.object({
  text: z.string().trim().max(2000),
  language: z.string().trim().max(64).optional(),
  duration: z.number().optional(),
});

const mimeExtensions: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "mp4",
  "audio/m4a": "m4a",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
};

export class VoiceServiceError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function normalizeAudioMime(rawType: string) {
  const mime = rawType.split(";")[0].trim().toLowerCase();
  return mime in mimeExtensions ? mime : "";
}

export async function transcribeWithGroq(params: {
  audio: Uint8Array;
  mimeType: string;
  apiKey: string;
  model?: string;
  signal: AbortSignal;
}): Promise<{transcript: string; language?: string}> {
  const ext = mimeExtensions[params.mimeType] ?? "webm";
  const form = new FormData();
  const bytes = new Uint8Array(params.audio);
  form.append("file", new Blob([bytes], {type: params.mimeType}), `command.${ext}`);
  form.append("model", params.model?.trim() || "whisper-large-v3-turbo");
  // Omit `language` intentionally so Whisper auto-detects English, Hindi, Hinglish, Marathi, Kannada, etc.
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");

  const response = await fetch(GROQ_TRANSCRIPTION_URL, {
    method: "POST",
    headers: {Authorization: `Bearer ${params.apiKey}`},
    body: form,
    signal: params.signal,
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const apiMessage = typeof (payload as {error?: {message?: string}} | null)?.error?.message === "string"
      ? (payload as {error: {message: string}}).error.message
      : "";
    if (response.status === 429 || /rate limit/i.test(apiMessage)) {
      const retry = response.headers.get("retry-after");
      throw new VoiceServiceError(
        retry ? `Groq voice transcription is rate limited. Try again in ${retry} seconds.` : "Groq voice transcription is rate limited. Wait a moment and try again.",
        429,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new VoiceServiceError("Groq rejected the server API key. Check GROQ_API_KEY.", 502);
    }
    if (response.status === 400 || response.status === 415) {
      throw new VoiceServiceError("The recorded audio format could not be processed. Try speaking clearly for 1-15 seconds.", 422);
    }
    throw new VoiceServiceError("Groq transcription is temporarily unavailable. Try again or type your command.", 502);
  }

  const parsed = groqResponse.safeParse(payload);
  if (!parsed.success) {
    throw new VoiceServiceError("Groq returned an unexpected transcription format.", 502);
  }
  return {
    transcript: parsed.data.text,
    ...(parsed.data.language ? {language: parsed.data.language} : {}),
  };
}
