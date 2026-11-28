import { OBLIGATION_KIND_SINGULAR } from "./commitments";
import { FLOW_LABEL, reportCurrencies, type PeriodReport } from "./reports";
import type { ObligationKind } from "./types";

/**
 * Estructura común del informe para exportar a PDF y Excel: la misma tabla
 * sale igual en los dos formatos. Los importes viajan como número con su
 * moneda (para que Excel los sume) y las fechas como texto ISO.
 */
export type Cell = string | number | null | { money: number; currency: string } | { date: string | null };
export interface Table {
  title: string;
  note?: string;
  headers: string[];
  /** Columnas numéricas (alineadas a la derecha). */
  numeric?: number[];
  rows: Cell[][];
}

const m = (v: number | null | undefined, currency: string): Cell => (v === null || v === undefined ? null : { money: v, currency });
const d = (v: string | null | undefined): Cell => ({ date: v ?? null });

const KIND_ES: Record<string, string> = { ingreso: "Ingreso", gasto: "Gasto" };

export function reportTables(r: PeriodReport): Table[] {
  const curs = reportCurrencies(r);
  const t: Table[] = [];

  t.push({
    title: "Caja inicial y final",
    note: "Caja inicial = saldo final del cierre anterior + ajustes posteriores a ese cierre.",
    headers: ["Moneda", "Caja inicial", "Según cierre anterior", "Entradas", "Salidas", "Caja final", "Según bancos"],
    numeric: [1, 2, 3, 4, 5, 6],
    rows: r.cash
      .filter((c) => curs.includes(c.currency))
      .map((c) => [c.currency, m(c.opening, c.currency), m(c.opening_closed, c.currency), m(c.inflows, c.currency), m(c.outflows, c.currency), m(c.closing, c.currency), m(c.bank_total, c.currency)]),
  });

  t.push({
    title: "Saldos por cuenta",
    headers: ["Cuenta", "Socio", "Moneda", "Inicial", "Entradas", "Salidas", "Final", "Banco", "Diferencia"],
    numeric: [3, 4, 5, 6, 7, 8],
    rows: r.accounts.map((a) => [
      a.name,
      a.partner_name ?? "",
      a.currency,
      m(a.opening, a.currency),
      m(a.inflows, a.currency),
      m(a.outflows, a.currency),
      m(a.closing, a.currency),
      m(a.bank_balance, a.currency),
      a.difference === null ? "sin conciliar" : m(a.difference, a.currency),
    ]),
  });

  t.push({
    title: "Resultado del período (devengado)",
    headers: ["Moneda", "Ingresos", "Gastos", "Resultado"],
    numeric: [1, 2, 3],
    rows: r.result.filter((x) => curs.includes(x.currency)).map((x) => [x.currency, m(x.income, x.currency), m(x.expenses, x.currency), m(x.result, x.currency)]),
  });

  t.push({
    title: "Ingresos y egresos por categoría",
    headers: ["Moneda", "Tipo", "Cuenta", "Importe"],
    numeric: [3],
    rows: r.income_expense.map((x) => [x.currency, KIND_ES[x.type] ?? x.type, x.name, m(x.amount, x.currency)]),
  });

  t.push({
    title: "Movimientos de caja por tipo",
    note: "Netos de anulaciones. Las transferencias entre cuentas no cambian el total (sólo sus comisiones).",
    headers: ["Moneda", "Concepto", "Entradas", "Salidas", "Neto"],
    numeric: [2, 3, 4],
    rows: r.flows.map((f) => [f.currency, FLOW_LABEL[f.kind] ?? f.kind, m(f.inflows, f.currency), m(f.outflows, f.currency), m(f.net, f.currency)]),
  });

  t.push({
    title: "Resumen por socio",
    headers: ["Socio", "Moneda", "Custodia inicial", "Custodia final", "Facturó", "Cobró en su cuenta", "Sueldo generado", "Sueldo pagado", "Adicional generado", "Adicional pagado", "Meraki le debe"],
    numeric: [2, 3, 4, 5, 6, 7, 8, 9, 10],
    rows: r.partners.map((p) => [
      p.name, p.currency, m(p.custody_opening, p.currency), m(p.custody_closing, p.currency), m(p.invoiced, p.currency), m(p.collected, p.currency),
      m(p.salary_accrued, p.currency), m(p.salary_paid, p.currency), m(p.extras_accrued, p.currency), m(p.extras_paid, p.currency), m(p.owed_total, p.currency),
    ]),
  });

  t.push({
    title: "Resumen por proyecto",
    note: "Resultado preliminar = facturado - costos directos imputados - adicionales de rodaje. No incluye sueldos ni gastos generales sin distribuir.",
    headers: ["Proyecto", "Cliente", "Moneda", "Facturado mes", "Cobrado mes", "Costos mes", "Facturado total", "Cobrado total", "Costos total", "Por cobrar", "Resultado prelim."],
    numeric: [3, 4, 5, 6, 7, 8, 9, 10],
    rows: r.projects.map((p) => [
      p.name, p.client, p.currency, m(p.invoiced_period, p.currency), m(p.collected_period, p.currency), m(p.costs_period + p.extras_period, p.currency),
      m(p.invoiced_total, p.currency), m(p.collected_total, p.currency), m(p.costs_total + p.extras_total, p.currency), m(p.receivable, p.currency),
      m(p.result_prelim, p.currency),
    ]),
  });

  t.push({
    title: "Facturas emitidas en el mes",
    headers: ["Número", "Fecha", "Cliente", "Proyecto", "Emisor", "Moneda", "Importe", "Estado"],
    numeric: [6],
    rows: r.invoices.map((i) => [i.number, d(i.issue_date), i.client, i.project, i.issuer, i.currency, m(i.amount, i.currency), i.voided ? "Anulada" : "Vigente"]),
  });

  t.push({
    title: "Cuentas por cobrar al cierre",
    headers: ["Cliente", "Proyecto", "Factura", "Emisor", "Emitida", "Vence", "Moneda", "Importe", "Cobrado", "Pendiente", "Días de atraso"],
    numeric: [7, 8, 9, 10],
    rows: r.receivables.map((i) => [i.client, i.project, i.number, i.issuer, d(i.issue_date), d(i.due_date), i.currency, m(i.amount, i.currency), m(i.collected, i.currency), m(i.outstanding, i.currency), i.days_overdue]),
  });

  t.push({
    title: "Obligaciones pendientes al cierre",
    headers: ["#", "Tipo", "Detalle", "Socio / proveedor", "Moneda", "Vence", "Importe", "Pagado", "Pendiente"],
    numeric: [6, 7, 8],
    rows: r.obligations.map((o) => [
      o.number, OBLIGATION_KIND_SINGULAR[o.kind as ObligationKind] ?? o.kind, o.description, o.vendor_name ?? o.partner_name ?? "", o.currency, d(o.due_date),
      m(o.amount, o.currency), m(o.paid, o.currency), m(o.pending, o.currency),
    ]),
  });

  t.push({
    title: "Deudas con socios al cierre",
    headers: ["Socio", "Moneda", "Sueldos", "Adicionales", "Reintegros", "Préstamos"],
    numeric: [2, 3, 4, 5],
    rows: r.partner_liabilities.map((l) => [l.partner_name, l.currency, m(l.salaries, l.currency), m(l.extras, l.currency), m(l.reimbursements, l.currency), m(l.loans, l.currency)]),
  });

  t.push({
    title: "Reserva acumulada",
    note: "La reserva es parte de la caja (clasificación), no dinero adicional. Propuesta = reserva anterior + resultado, entre 0 y lo disponible.",
    headers: ["Moneda", "Reserva anterior", "Resultado del mes", "Caja", "Compromisos", "Disponible", "Propuesta", "Confirmada"],
    numeric: [1, 2, 3, 4, 5, 6, 7],
    rows: curs.map((c) => {
      const p = r.reserve.proposal[c];
      const a = r.reserve.confirmed?.[c]?.amount;
      return [c, m(p.opening, c), m(p.result, c), m(p.cash, c), m(p.commitments, c), m(p.available, c), m(p.proposed, c), m(a ?? null, c)];
    }),
  });

  t.push({
    title: "Diferencias de conciliación",
    headers: ["Cuenta", "Moneda", "Calculado", "Banco", "Diferencia", "Nota"],
    numeric: [2, 3, 4],
    rows: r.accounts
      .filter((a) => a.difference !== 0)
      .map((a) => [a.name, a.currency, m(a.closing, a.currency), m(a.bank_balance, a.currency), a.difference === null ? "sin conciliar" : m(a.difference, a.currency), a.reconciliation_note ?? ""]),
  });

  if (r.adjustments.length > 0) {
    t.push({
      title: "Ajustes posteriores al cierre",
      headers: ["Operación", "Fecha", "Detalle", "Efecto en caja", "Revisado"],
      rows: r.adjustments.map((a) => [
        a.operation_number,
        d(a.entry_date),
        a.description,
        Object.entries(a.cash_effect).map(([c, v]) => `${c} ${v}`).join(" / ") || "no mueve caja",
        a.reviewed ? `Sí: ${a.review_note ?? ""}` : "Pendiente",
      ]),
    });
  }

  t.push({
    title: "Verificaciones",
    headers: ["Control", "Resultado"],
    rows: [
      ["Caja inicial + entradas - salidas = caja final", r.checks.cash_identity ? "OK" : "ERROR"],
      ["Los movimientos por tipo explican la variación de caja", r.checks.flows_match ? "OK" : "ERROR"],
      ["Asientos del libro mayor equilibrados", r.checks.ledger_balanced ? "OK" : "ERROR"],
      ["Movimientos del mes en borrador o pendientes (no cuentan)", r.checks.pending_operations],
    ],
  });

  return t;
}

const moneyFmt = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateFmt = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });

export function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  if (typeof c === "string") return c;
  if (typeof c === "number") return String(c);
  if ("money" in c) return moneyFmt.format(c.money);
  return c.date ? dateFmt.format(new Date(`${c.date.slice(0, 10)}T00:00:00Z`)) : "";
}
