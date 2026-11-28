import { toNumber } from "./format";
import type { BudgetStatus, InvoiceState, InvoiceView, PaymentTerm, ProjectStatus } from "./types";

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  propuesta: "Propuesta",
  en_curso: "En curso",
  finalizado: "Finalizado",
  cancelado: "Cancelado",
};

export const PROJECT_STATUS_STYLE: Record<ProjectStatus, string> = {
  propuesta: "bg-zinc-800 text-zinc-300",
  en_curso: "bg-sky-500/15 text-sky-300",
  finalizado: "bg-emerald-500/10 text-emerald-300",
  cancelado: "bg-rose-500/10 text-rose-300",
};

export const BUDGET_STATUS_LABEL: Record<BudgetStatus, string> = {
  borrador: "Borrador",
  enviado: "Enviado al cliente",
  aprobado: "Aprobado",
  rechazado: "Rechazado",
  reemplazado: "Reemplazado",
};

export const INVOICE_STATE_LABEL: Record<InvoiceState, string> = {
  emitida: "Por cobrar",
  parcial: "Cobro parcial",
  vencida: "Vencida",
  cobrada: "Cobrada",
  anulada: "Anulada",
};

export const INVOICE_STATE_STYLE: Record<InvoiceState, string> = {
  emitida: "bg-amber-500/15 text-amber-300",
  parcial: "bg-sky-500/15 text-sky-300",
  vencida: "bg-rose-500/15 text-rose-300",
  cobrada: "bg-emerald-500/10 text-emerald-300",
  anulada: "bg-zinc-800 text-zinc-500 line-through",
};

export const WHEN_LABEL: Record<NonNullable<PaymentTerm["when"]>, string> = {
  inicio: "Al inicio",
  finalizacion: "Al finalizar",
  otro: "Otro momento",
};

export const DEFAULT_TERMS: PaymentTerm[] = [
  { label: "Anticipo", pct: 50, when: "inicio" },
  { label: "Saldo al finalizar", pct: 50, when: "finalizacion" },
];

export function termsLabel(terms: PaymentTerm[]): string {
  return terms.map((t) => `${t.pct}% ${t.label.toLowerCase()}`).join(" · ");
}

export function isDefaultTerms(terms: PaymentTerm[]): boolean {
  return (
    terms.length === 2 &&
    terms[0].pct === 50 &&
    terms[1].pct === 50 &&
    terms[0].label === DEFAULT_TERMS[0].label &&
    terms[1].label === DEFAULT_TERMS[1].label
  );
}

/** Para cada hito del esquema: lo esperado según el presupuesto aprobado, lo facturado y lo cobrado. */
export function milestoneProgress(terms: PaymentTerm[], budget: number | null, invoices: InvoiceView[]) {
  const valid = invoices.filter((i) => !i.voided);
  const rows = terms.map((t) => {
    const inv = valid.filter((i) => i.concept === t.label);
    return {
      ...t,
      expected: budget === null ? null : Math.round(budget * t.pct) / 100,
      invoiced: inv.reduce((s, i) => s + toNumber(i.amount), 0),
      collected: inv.reduce((s, i) => s + toNumber(i.collected), 0),
    };
  });
  const other = valid.filter((i) => !terms.some((t) => t.label === i.concept));
  return {
    rows,
    otherInvoiced: other.reduce((s, i) => s + toNumber(i.amount), 0),
    otherCollected: other.reduce((s, i) => s + toNumber(i.collected), 0),
  };
}
