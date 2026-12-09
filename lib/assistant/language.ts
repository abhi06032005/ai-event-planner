import type { AssistantLanguage } from "./tools";

export function detectLanguageFromInput(text: string, whisperLang?: string): AssistantLanguage {
  const sample = text.trim();
  if (/[\u0900-\u097F]/.test(sample)) {
    const raw = (whisperLang ?? "").toLowerCase();
    if (raw.includes("marathi")) return "mr";
    return /\b(आहे|नाही|करा|बजेट|कार्यक्रम|पाहुणे)\b/.test(sample) ? "mr" : "hi";
  }
  if (/[\u0C80-\u0CFF]/.test(sample)) return "kn";

  const lower = sample.toLowerCase();
  const hinglishHits = (lower.match(/\b(ka|ki|ke|ko|me|mein|hai|hain|karo|karna|chahiye|badhao|ghatao|kam|zyada|aur|batao|dikhao|hatao|jodo|rupaye|rupee|log|logo|mehman|kal|aaj|parso|haan|nahi|mat|mera|meri|kya|kitna|kitne|sab|theek)\b/g) ?? []).length;
  if (hinglishHits >= 2 || (hinglishHits >= 1 && /\b(budget|task|event|schedule|guests|decoration|food|catering)\b/i.test(lower))) {
    return "hinglish";
  }

  const normalized = (whisperLang ?? "").toLowerCase();
  if (normalized.includes("hindi")) return "hi";
  if (normalized.includes("marathi")) return "mr";
  if (normalized.includes("kannada")) return "kn";
  if (normalized && !normalized.includes("english")) return "other";
  return "en";
}

export function speechBcp47(lang: AssistantLanguage): string {
  switch (lang) {
    case "hi":
      return "hi-IN";
    case "hinglish":
      return "en-IN";
    case "mr":
      return "mr-IN";
    case "kn":
      return "kn-IN";
    default:
      return "en-IN";
  }
}

export function pickVoiceForLanguage(voices: SpeechSynthesisVoice[], lang: AssistantLanguage): SpeechSynthesisVoice | undefined {
  if (!voices.length) return undefined;
  const target = speechBcp47(lang).toLowerCase();
  const prefix = target.split("-")[0];
  return (
    voices.find(voice => voice.lang.toLowerCase() === target) ??
    voices.find(voice => voice.lang.toLowerCase().startsWith(prefix + "-")) ??
    (lang === "hinglish" ? voices.find(voice => voice.lang.toLowerCase().startsWith("en-")) : undefined) ??
    voices.find(voice => voice.lang.toLowerCase().startsWith("en-"))
  );
}

export function sayInLanguage(lang: AssistantLanguage, variants: {en: string; hi?: string; hinglish?: string; mr?: string; kn?: string}): string {
  if (lang === "hi") return variants.hi ?? variants.hinglish ?? variants.en;
  if (lang === "hinglish") return variants.hinglish ?? variants.en;
  if (lang === "mr") return variants.mr ?? variants.hi ?? variants.en;
  if (lang === "kn") return variants.kn ?? variants.en;
  return variants.en;
}
