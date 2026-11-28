import { getSession } from "./data";
import type { Currency } from "./format";
import { KIND_LABEL } from "./operations";
import type { OperationKind } from "./types";

// ---------------------------------------------------------------------
// Tipos del informe del período (ver public.period_report en la Etapa 4)
// Los importes llegan de jsonb como number.
// ---------------------------------------------------------------------
export type Num = number;

export interface ReportAccount {
  account_id: string;
  name: string;
  bank: string | null;
  currency: Currency;
  partner_id: string | null;
  partner_name: string | null;
  opening: Num;
  opening_closed: Num | null;
  inflows: Num;
  outflows: Num;
  closing: Num;
  bank_balance: Num | null;
  difference: Num | null;
  reconciliation_note: string | null;
  reconciled: boolean;
}

export interface ReportCash {
  currency: Currency;
  opening: Num;
  opening_closed: Num | null;
  inflows: Num;
  outflows: Num;
  closing: Num;
  bank_total: Num | null;
  accounts: number;
}

export interface ReportFlow {
  currency: Currency;
  kind: OperationKind;
  inflows: Num;
  outflows: Num;
  net: Num;
}

export interface ReportIE {
  currency: Currency;
  type: "ingreso" | "gasto";
  name: string;
  category_id: string | null;
  amount: Num;
}

export interface ReportResult {
  currency: Currency;
  income: Num;
  expenses: Num;
  result: Num;
}

export interface ReportPartner {
  partner_id: string;
  name: string;
  currency: Currency;
  custody_opening: Num;
  custody_closing: Num;
  invoiced: Num;
  collected: Num;
  salary_accrued: Num;
  salary_paid: Num;
  extras_accrued: Num;
  extras_paid: Num;
  reimbursements_paid: Num;
  out_of_pocket: Num;
  owed_salaries: Num;
  owed_extras: Num;
  owed_reimbursements: Num;
  owed_loans: Num;
  owed_total: Num;
}

export interface ReportProject {
  project_id: string;
  number: number;
  name: string;
  client: string;
  status: string;
  currency: Currency;
  invoiced_period: Num;
  collected_period: Num;
  costs_period: Num;
  extras_period: Num;
  invoiced_total: Num;
  collected_total: Num;
  costs_total: Num;
  extras_total: Num;
  receivable: Num;
  result_prelim: Num;
}

export interface ReportInvoice {
  number: string;
  client: string;
  project: string;
  issuer: string;
  issue_date: string;
  currency: Currency;
  amount: Num;
  voided: boolean;
}

export interface ReportReceivable {
  invoice_id: string;
  number: string;
  client: string;
  project: string;
  issuer: string;
  issue_date: string;
  due_date: string | null;
  currency: Currency;
  amount: Num;
  collected: Num;
  outstanding: Num;
  days_overdue: number;
}

export interface ReportObligation {
  obligation_id: string;
  number: number;
  kind: string;
  description: string;
  partner_name: string | null;
  vendor_name: string | null;
  project_name: string | null;
  currency: Currency;
  amount: Num;
  paid: Num;
  pending: Num;
  due_date: string | null;
  overdue: boolean;
}

export interface ReportLiability {
  partner_id: string;
  partner_name: string;
  currency: Currency;
  salaries: Num;
  extras: Num;
  reimbursements: Num;
  loans: Num;
}

export interface ReserveLine {
  opening: Num;
  result: Num;
  cash: Num;
  commitments: Num;
  available: Num;
  proposed: Num;
  amount?: Num;
}
export type ReserveProposal = Record<Currency, ReserveLine>;
export type ReserveConfirmed = Record<Currency, ReserveLine> & { note?: string | null; by?: string; at?: string };

export interface ReportAdjustment {
  operation_number: number;
  operation_id: string;
  kind: OperationKind;
  description: string;
  entry_date: string;
  posted_at: string;
  cash_effect: Partial<Record<Currency, Num>>;
  result_effect: Partial<Record<Currency, Num>>;
  reviewed: boolean;
  review_note: string | null;
}

export interface StepState {
  by: string;
  at: string;
  note: string | null;
}

export interface PeriodReport {
  version: number;
  period: string;
  start: string;
  end: string;
  generated_at: string;
  generated_by: string | null;
  previous_closing: { id: string; closed_at: string } | null;
  accounts: ReportAccount[];
  cash: ReportCash[];
  flows: ReportFlow[];
  income_expense: ReportIE[];
  result: ReportResult[];
  partners: ReportPartner[];
  projects: ReportProject[];
  invoices: ReportInvoice[];
  receivables: ReportReceivable[];
  obligations: ReportObligation[];
  partner_liabilities: ReportLiability[];
  reserve: { proposal: ReserveProposal; confirmed: ReserveConfirmed | null };
  adjustments: ReportAdjustment[];
  checks: { cash_identity: boolean; flows_match: boolean; ledger_balanced: boolean; pending_operations: number };
  // Sólo en el informe congelado:
  steps?: Record<string, StepState>;
  notes?: string | null;
  closed_by?: string;
  closed_at?: string;
}

export type ClosingStatus = "en_curso" | "cerrado" | "reabierto";

export interface Closing {
  id: string;
  period: string;
  status: ClosingStatus;
  steps: Record<string, StepState>;
  reserve: ReserveConfirmed | null;
  notes: string | null;
  started_by: string;
  started_at: string;
  closed_by: string | null;
  closed_at: string | null;
  reopened_by: string | null;
  reopened_at: string | null;
  reopen_reason: string | null;
  adjustments: number;
  adjustments_pending: number;
  cash: ReportCash[] | null;
}

export interface PeriodAdjustment {
  id: number;
  closing_id: string;
  closing_period: string;
  entry_id: string;
  operation_id: string;
  operation_number: number;
  kind: OperationKind;
  description: string;
  operation_status: string;
  entry_date: string;
  posted_at: string;
  created_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  cash_effect: Partial<Record<Currency, Num>>;
  result_effect: Partial<Record<Currency, Num>>;
}

export interface PeriodReconciliation {
  account_id: string;
  name: string;
  currency: Currency;
  partner_name: string | null;
  computed: string;
  reconciliation_id: string | null;
  bank_balance: string | null;
  difference: string | null;
  note: string | null;
  reconciled_by: string | null;
  reconciled_at: string | null;
}

// ---------------------------------------------------------------------
// Pasos del cierre guiado (sección 7 del documento maestro)
// ---------------------------------------------------------------------
export const CLOSING_STEPS = [
  { key: "facturas_cobros", title: "Revisar facturas emitidas y cobros registrados" },
  { key: "gastos_proveedores", title: "Revisar gastos y proveedores" },
  { key: "saldos_reales", title: "Confirmar saldos reales de las cuentas" },
  { key: "diferencias", title: "Resolver diferencias de conciliación" },
  { key: "sueldos_adicionales", title: "Revisar sueldos y adicionales generados y pagados" },
  { key: "cuotas_compromisos", title: "Revisar cuotas y compromisos pendientes" },
  { key: "por_cobrar", title: "Revisar facturas por cobrar" },
  { key: "caja_reserva", title: "Confirmar saldo de caja y reserva" },
  { key: "informe", title: "Generar el informe del período" },
] as const;
export type StepKey = (typeof CLOSING_STEPS)[number]["key"];

export const CLOSING_STATUS_LABEL: Record<ClosingStatus | "sin_iniciar", string> = {
  sin_iniciar: "Sin iniciar",
  en_curso: "En curso",
  cerrado: "Cerrado",
  reabierto: "Reabierto",
};

export const FLOW_LABEL: Partial<Record<OperationKind, string>> = {
  ...KIND_LABEL,
  cobro: "Cobros de facturas",
  ingreso: "Otros ingresos",
  egreso: "Egresos (gastos y pagos)",
  pago_remuneracion: "Sueldos y adicionales pagados",
  reintegro: "Reintegros a socios",
  transferencia: "Transferencias (comisiones)",
  cambio_moneda: "Cambios de moneda",
  ajuste_conciliacion: "Ajustes de conciliación",
  apertura: "Saldos iniciales",
};

// ---------------------------------------------------------------------
// Meses: "2027-01" <-> "2027-01-01"
// ---------------------------------------------------------------------
export function isMonth(ym: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(ym);
}

export function monthStart(ym: string): string {
  return `${ym.slice(0, 7)}-01`;
}

/** Meses desde "from" hasta "to" inclusive (formato YYYY-MM). */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  const [ty, tm] = to.slice(0, 7).split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

const shortMonth = new Intl.DateTimeFormat("es-AR", { month: "short", year: "2-digit", timeZone: "UTC" });
export function monthShort(ym: string): string {
  return shortMonth.format(new Date(`${ym.slice(0, 7)}-01T00:00:00Z`)).replace(".", "");
}

/** Suma por moneda de un arreglo (evita mezclar ARS y USD). */
export function sumBy<T>(items: T[], cur: Currency, curOf: (t: T) => string, value: (t: T) => number): number {
  return Math.round(items.filter((i) => curOf(i) === cur).reduce((s, i) => s + value(i), 0) * 100) / 100;
}

/**
 * Informe de un mes: si está cerrado, el congelado; si no, el calculado ahora
 * (preliminar). Devuelve también el cierre vigente, si lo hay.
 */
export async function getPeriodReport(ym: string): Promise<{ report: PeriodReport | null; closing: Closing | null; frozen: boolean; error?: string }> {
  const { supabase } = await getSession();
  const period = monthStart(ym);
  const { data: closingRow } = await supabase.from("v_closings").select("*").eq("period", period).neq("status", "reabierto").maybeSingle();
  const closing = (closingRow as Closing | null) ?? null;
  if (closing?.status === "cerrado") {
    const { data } = await supabase.from("monthly_closings").select("snapshot").eq("id", closing.id).single();
    const snap = data?.snapshot as PeriodReport;
    // Los ajustes posteriores se leen vivos (el informe congelado no cambia).
    const { data: adj } = await supabase.from("v_period_adjustments").select("*").eq("closing_id", closing.id).order("id");
    snap.adjustments = ((adj ?? []) as PeriodAdjustment[]).map((a) => ({
      operation_number: a.operation_number,
      operation_id: a.operation_id,
      kind: a.kind,
      description: a.description,
      entry_date: a.entry_date,
      posted_at: a.posted_at,
      cash_effect: a.cash_effect,
      result_effect: a.result_effect,
      reviewed: a.reviewed_at !== null,
      review_note: a.review_note,
    }));
    return { report: snap, closing, frozen: true };
  }
  const { data, error } = await supabase.rpc("period_report", { p_period: period });
  if (error) return { report: null, closing, frozen: false, error: error.message };
  return { report: data as PeriodReport, closing, frozen: false };
}

/** Monedas que aparecen en el informe (ARS siempre). */
export function reportCurrencies(r: PeriodReport): Currency[] {
  const set = new Set<Currency>(["ARS"]);
  for (const c of r.cash) if (c.accounts > 0 || c.closing !== 0 || c.opening !== 0) set.add(c.currency);
  for (const x of r.result) if (x.income !== 0 || x.expenses !== 0) set.add(x.currency);
  return (["ARS", "USD"] as Currency[]).filter((c) => set.has(c));
}
