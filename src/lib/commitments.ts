import { getSession } from "./data";
import type { Frequency, ObligationKind, ObligationState, ShootConfig } from "./types";

export const OBLIGATION_KIND_LABEL: Record<ObligationKind | "reintegro" | "prestamo", string> = {
  sueldo: "Sueldos",
  adicional_rodaje: "Adicionales por rodaje",
  gasto_recurrente: "Gastos recurrentes",
  cuota: "Cuotas de equipamiento",
  proveedor: "Proveedores",
  reintegro: "Reintegros a socios",
  prestamo: "Préstamos de socios",
};

export const OBLIGATION_KIND_SINGULAR: Record<ObligationKind, string> = {
  sueldo: "Sueldo",
  adicional_rodaje: "Adicional por rodaje",
  gasto_recurrente: "Gasto recurrente",
  cuota: "Cuota",
  proveedor: "Proveedor",
};

export const OBLIGATION_STATE_LABEL: Record<ObligationState, string> = {
  pendiente: "Pendiente",
  parcial: "Pago parcial",
  vencido: "Vencido",
  pagado: "Pagado",
  a_definir: "Importe a definir",
  anulado: "Anulado",
};

export const OBLIGATION_STATE_STYLE: Record<ObligationState, string> = {
  pendiente: "bg-amber-500/15 text-amber-300",
  parcial: "bg-sky-500/15 text-sky-300",
  vencido: "bg-rose-500/15 text-rose-300",
  pagado: "bg-emerald-500/10 text-emerald-300",
  a_definir: "bg-zinc-800 text-zinc-300",
  anulado: "bg-zinc-800 text-zinc-500 line-through",
};

export const FREQUENCY_LABEL: Record<Frequency, string> = {
  mensual: "Mensual",
  bimestral: "Cada 2 meses",
  trimestral: "Cada 3 meses",
  semestral: "Cada 6 meses",
  anual: "Anual",
};

export const CRITERION_LABEL = {
  por_jornada: "Un adicional por cada día de rodaje",
  por_rodaje: "Un adicional por rodaje, aunque dure varios días",
} as const;

const monthFmt = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });

/** "2027-01-01" -> "enero de 2027" */
export function monthLabel(period: string): string {
  return monthFmt.format(new Date(`${period.slice(0, 7)}-01T00:00:00Z`));
}

/** Suma n meses a "YYYY-MM" y devuelve "YYYY-MM". */
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export async function getShootConfig(): Promise<ShootConfig> {
  const { supabase } = await getSession();
  const { data } = await supabase.from("settings").select("value").eq("key", "adicional_rodaje").maybeSingle();
  const v = (data?.value ?? {}) as Partial<ShootConfig>;
  return {
    beneficiario: v.beneficiario ?? null,
    importe: v.importe ?? null,
    moneda: v.moneda ?? "ARS",
    criterio: v.criterio ?? null,
  };
}

/** Genera los vencimientos de gastos recurrentes pendientes (idempotente). */
export async function syncRecurring(): Promise<void> {
  const { supabase } = await getSession();
  await supabase.rpc("generate_recurring_obligations", { p_until: null });
}
