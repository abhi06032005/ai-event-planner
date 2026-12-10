import { currencies, eventTypes, localDate, toMinor } from "../utils/format";
import type { Requirements } from "../schemas/plan";

const units = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const scales: Record<string, number> = {thousand: 1_000, hazaar: 1_000, hazar: 1_000, "हजार": 1_000, "हज़ार": 1_000, lakh: 100_000, lakhs: 100_000, million: 1_000_000, crore: 10_000_000, crores: 10_000_000};
const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ordinals = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth",
  "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth"];

export function spokenNumber(value: string): number {
  const source = value.toLowerCase().replaceAll(",", "").trim();
  if (/^\d+(\.\d{1,2})?$/.test(source)) return Number(source);
  if (/^\d+(\.\d{1,2})?\s*[km]$/.test(source)) return Number(source.slice(0, -1)) * (source.endsWith("k") ? 1_000 : 1_000_000);
  const [whole, fraction] = source.split(/\s+point\s+/);
  let group = 0;
  let sum = 0;
  for (const word of whole.split(/[\s-]+/)) {
    if (word === "and") continue;
    if (word === "hundred") group = (group || 1) * 100;
    else if (scales[word]) {sum += (group || 1) * scales[word]; group = 0;}
    else if (units.includes(word)) group += units.indexOf(word);
    else if (word && tens.includes(word)) group += tens.indexOf(word) * 10;
    else if (/^\d+(\.\d{1,2})?$/.test(word)) group += Number(word);
    else return NaN;
  }
  if (!fraction) return sum + group;
  const digits = fraction.split(/\s+/).map(word => /^\d+$/.test(word) ? word : units.indexOf(word)).join("");
  return /^\d{1,2}$/.test(digits) ? sum + group + Number("0." + digits) : NaN;
}

export function spokenDate(value: string, today = localDate()): string {
  const normalized = value.trim().toLowerCase().replace(/^(on|the)\s+/, "").replace(/(\d+)(st|nd|rd|th)\b/g, "$1").replace(/[.!?]$/, "")
    .replace(/\b(twenty|thirty)[ -](first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\b/g,
      (_, base: string, ordinal: string) => String((base === "twenty" ? 20 : 30) + ordinals.indexOf(ordinal) + 1))
    .replace(/\b[a-z]+\b/g, word => word === "twentieth" ? "20" : word === "thirtieth" ? "30" :
      ordinals.includes(word) ? String(ordinals.indexOf(word) + 1) : word);
  if (normalized === "today" || normalized === "tomorrow" || normalized === "next week") {
    const days = normalized === "tomorrow" ? 1 : normalized === "next week" ? 7 : 0;
    return new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return normalized;
  const monthFirst = normalized.match(/^([a-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
  const dayFirst = normalized.match(/^(\d{1,2})(?:\s+of)?\s+([a-z]+)(?:,?\s+(\d{4}))?$/);
  const month = months.indexOf((monthFirst?.[1] ?? dayFirst?.[2] ?? "").slice(0, 3));
  const day = Number(monthFirst?.[2] ?? dayFirst?.[1]);
  if (month < 0 || !day || day > 31) return "";
  const year = Number(today.slice(0, 4));
  const explicitYear = monthFirst?.[3] ?? dayFirst?.[3];
  function parse(requestedYear: number) {
    const date = new Date(Date.UTC(requestedYear, month, day));
    return date.getUTCMonth() === month && date.getUTCFullYear() === requestedYear ? date.toISOString().slice(0, 10) : "";
  }
  const parsed = parse(explicitYear ? Number(explicitYear) : year);
  return !explicitYear && parsed && parsed < today ? parse(year + 1) : parsed;
}

export function spokenTime(value: string) {
  const clean = value.toLowerCase().trim().replace(/[.]/g, "");
  const numeric = clean.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  const words = numeric ? null : clean.match(/^(.+?)\s+(am|pm)$/);
  if (!numeric && !words) return "";
  const hour = numeric ? Number(numeric[1]) : spokenNumber(words![1]);
  const minute = Number(numeric?.[2] ?? 0);
  const period = numeric?.[3] ?? words?.[2];
  if (!Number.isInteger(hour) || minute > 59 || (period ? hour < 1 || hour > 12 : hour > 23)) return "";
  return `${String(period ? hour % 12 + (period === "pm" ? 12 : 0) : hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function spokenAmount(value: string) {
  const stripped = value.replace(/\b(indian rupees?|rupees?|dollars?|euros?|pounds?|inr|usd|eur|gbp|cad|aud|sgd|aed)\b/gi, "").replace(/[₹$€£]/g, "").trim();
  const number = spokenNumber(stripped);
  return toMinor(String(number));
}

export function spokenBudgetAnswer(value: string) {
  const text = value.trim()
    .replace(/^(?:set (?:the )?(?:total )?budget to|(?:total )?budget (?:is|of|to)|make it|use|up to|at most)\s+/i, "")
    .replace(/[.!?]$/, "")
    .replace(/[०-९]/g, digit => String("०१२३४५६७८९".indexOf(digit)))
    .replace(/(?:\b(?:rupaye?|rs)\.?\b|रुपये|रुपए|रुपया)/gi, "");
  return spokenAmount(text);
}

export function spokenType(value: string): Requirements["type"] | undefined {
  return eventTypes.find(type => new RegExp(`\\b${type.toLowerCase()}\\b`, "i").test(value))
    ?? (/\b(corporate|company)\b/i.test(value) ? "Corporate event" : undefined)
    ?? (/\bcustom\b/i.test(value) ? "Custom event" : undefined);
}

export function starterDetails(phrase: string): Partial<Requirements> {
  const type = spokenType(phrase);
  const datePhrase = phrase.match(/\b(today|tomorrow|next week|\d{4}-\d{2}-\d{2})\b/i)?.[1] ??
    phrase.match(/\bon\s+(.+?)(?=\s+(?:for|with|budget|and)\b|$)/i)?.[1];
  const guestPhrase = phrase.match(/\b(?:for|with)\s+([\w ,.-]+?)\s+(?:guests|people|participants)\b/i)?.[1] ??
    phrase.match(/\b([\d,]+)\s+(?:guests|people|participants)\b/i)?.[1];
  const reverseBudget = phrase.match(/(?:₹\s*)?([\d,]+(?:\.\d{1,2})?(?:\s*(?:k|m|thousand|lakh|lakhs))?)\s*(?:rs\.?|rupees?|inr)?\s*(?:total\s+)?budget\b/i)?.[1];
  const budgetPhrase = reverseBudget ?? phrase.match(/\b(?:budget(?: of| is| at)?|under|spend)\s+([₹$€£\w, .-]+?)(?=\s+(?:for|with|on|in)\b|[!?;]|$)/i)?.[1]?.replace(/\.$/, "");
  const count = guestPhrase ? spokenNumber(guestPhrase) : NaN;
  const budget = budgetPhrase ? spokenAmount(budgetPhrase) : NaN;
  const currency = currencies.find(code => new RegExp(`\\b${code}\\b`, "i").test(phrase))
    ?? (/\b(?:US dollars?|dollars?)\b|\$/i.test(phrase) ? "USD" : /\beuros?\b|€/i.test(phrase) ? "EUR" : /\bpounds?\b|£/i.test(phrase) ? "GBP" : undefined);
  const date = datePhrase ? spokenDate(datePhrase) : "";
  return {...(type && {type}), ...(date && {date}), ...(count > 0 && {guests: count}), ...(budget > 0 && {budget}), ...(currency && {currency})};
}


/** Capture obvious intake fields locally; ambiguous or operational commands stay with the assistant. */
export function intakeDetails(phrase: string, draft?: Partial<Requirements>, today = localDate()): Partial<Requirements> | undefined {
  const text = phrase.trim();
  if (/\b(?:not|don't|dont|cancel|delete|show|open|undo|example|instead of)\b/i.test(text)) return undefined;
  const parsed = starterDetails(text);
  const standaloneDate = draft && !draft.date ? spokenDate(text, today) : "";
  if (standaloneDate) return {date: standaloneDate};
  if (!draft && (!parsed.type || (!parsed.guests && !parsed.budget && !parsed.date))) return undefined;
  if (!Object.keys(parsed).length) return undefined;
  return parsed;
}
