export type Currency = "ARS" | "USD";
export const CURRENCIES: Currency[] = ["ARS", "USD"];

const formatters: Record<string, Intl.NumberFormat> = {
  ARS: new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  USD: new Intl.NumberFormat("es-AR", { style: "currency", currency: "USD", currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 2 }),
};

/** Los importes llegan de Postgres como string (numeric) o number. */
export function money(value: string | number | null | undefined, currency: string = "ARS"): string {
  const n = typeof value === "string" ? Number(value) : value ?? 0;
  return (formatters[currency] ?? formatters.ARS).format(Number.isFinite(n) ? n : 0);
}

export function rate(value: string | number | null | undefined): string {
  const n = toNumber(value);
  return new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);
}

export function toNumber(value: string | number | null | undefined): number {
  const n = typeof value === "string" ? Number(value) : value ?? 0;
  return Number.isFinite(n) ? n : 0;
}

const dateFmt = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const dateTimeFmt = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Argentina/Buenos_Aires",
});

export function date(value: string | null | undefined): string {
  if (!value) return "—";
  return dateFmt.format(new Date(value.length === 10 ? `${value}T00:00:00Z` : value));
}

export function dateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return dateTimeFmt.format(new Date(value));
}

/** Fecha de hoy en Argentina, formato YYYY-MM-DD. */
export function todayAR(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
}

/** "1.234,56" o "1234.56" -> "1234.56". Devuelve null si no es válido. */
export function parseAmount(input: string): string | null {
  const raw = input.replace(/\s|\$/g, "");
  if (!raw) return null;
  let normalized = raw;
  if (raw.includes(",")) normalized = raw.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return normalized;
}
