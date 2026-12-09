export const eventTypes = ["Wedding", "Birthday", "Corporate event", "Conference", "Hackathon", "College festival", "Custom event"] as const;
export const currencies = ["INR", "USD", "EUR", "GBP", "CAD", "AUD", "SGD", "AED"] as const;

export function localDate() {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function toMinor(value: string) {
  const trimmed = value.trim();
  if (trimmed.includes(",") && !/^(\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d{1,2})?$/.test(trimmed)) return NaN;
  const normalized = trimmed.replaceAll(",", "");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(normalized)) return NaN;
  const [units, fraction = ""] = normalized.split(".");
  return Number(units) * 100 + Number(fraction.padEnd(2, "0"));
}

export function money(value: number, currency: string) {
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en", {
    style: "currency", currency, minimumFractionDigits: value % 100 ? 2 : 0,
  }).format(value / 100);
}

export function dateLabel(date: string) {
  return new Intl.DateTimeFormat("en", {dateStyle: "medium", timeZone: "UTC"}).format(new Date(date));
}

export function budgetSummary(minorUnits: number, currency: string) {
  const major = (minorUnits / 100).toLocaleString("en-US", {maximumFractionDigits: 2});
  return `${major} ${currency} (${minorUnits} minor units)`;
}

