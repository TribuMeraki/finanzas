import { addMonths, monthLabel } from "./commitments";
import { getSession, getStartDate } from "./data";
import { money, todayAR, toNumber, type Currency } from "./format";
import type { InvoiceView, ObligationView } from "./types";

export interface Alert {
  key: string;
  tone: "warn" | "error" | "info";
  title: string;
  detail?: string;
  href: string;
}

function addDays(d: string, n: number): string {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

function totals<T>(items: T[], cur: (t: T) => string, val: (t: T) => number): string {
  const by = new Map<string, number>();
  for (const i of items) by.set(cur(i), (by.get(cur(i)) ?? 0) + val(i));
  return Array.from(by.entries())
    .map(([c, v]) => money(v, c))
    .join(" + ");
}

/**
 * Alertas de vencimientos y de control. Todas salen de reglas fijas sobre
 * los datos (sin estimaciones): compromisos vencidos o por vencer, facturas
 * vencidas, mes anterior sin cerrar, ajustes posteriores sin revisar, caja
 * proyectada negativa y reserva que supera lo disponible.
 */
export async function getAlerts(): Promise<Alert[]> {
  const { supabase } = await getSession();
  const today = todayAR();
  const in7 = addDays(today, 7);
  const prevMonth = addMonths(today.slice(0, 7), -1);
  const [startDate, obRes, invRes, closRes, projRes, lastClosedRes, commitRes, balRes] = await Promise.all([
    getStartDate(),
    supabase.from("v_obligations").select("id, description, currency, pending, due_date, state").is("voided_at", null).gt("pending", 0).lte("due_date", in7),
    supabase.from("v_invoices").select("id, number, client_name, currency, outstanding, days_overdue, state").eq("state", "vencida"),
    supabase.from("v_closings").select("period, status, adjustments_pending").neq("status", "reabierto"),
    supabase.rpc("cash_projection", { p_months: 3 }),
    supabase.from("monthly_closings").select("period, reserve").eq("status", "cerrado").order("period", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("v_commitments_summary").select("currency, pending"),
    supabase.from("v_account_balances").select("currency, balance"),
  ]);
  const alerts: Alert[] = [];

  const obligations = (obRes.data ?? []) as Pick<ObligationView, "id" | "description" | "currency" | "pending" | "due_date" | "state">[];
  const overdue = obligations.filter((o) => o.due_date && o.due_date < today);
  const soon = obligations.filter((o) => o.due_date && o.due_date >= today);
  if (overdue.length > 0) {
    alerts.push({
      key: "ob-vencidos",
      tone: "error",
      title: `${overdue.length} compromiso(s) vencido(s) sin pagar`,
      detail: `${totals(overdue, (o) => o.currency, (o) => toNumber(o.pending))}. ${overdue.slice(0, 3).map((o) => o.description).join(", ")}${overdue.length > 3 ? "…" : ""}`,
      href: "/compromisos",
    });
  }
  if (soon.length > 0) {
    alerts.push({
      key: "ob-7d",
      tone: "warn",
      title: `${soon.length} vencimiento(s) en los próximos 7 días`,
      detail: `${totals(soon, (o) => o.currency, (o) => toNumber(o.pending))}. ${soon.slice(0, 3).map((o) => o.description).join(", ")}${soon.length > 3 ? "…" : ""}`,
      href: "/compromisos",
    });
  }

  const invoices = (invRes.data ?? []) as Pick<InvoiceView, "id" | "number" | "client_name" | "currency" | "outstanding" | "days_overdue">[];
  if (invoices.length > 0) {
    alerts.push({
      key: "fc-vencidas",
      tone: "warn",
      title: `${invoices.length} factura(s) vencida(s) sin cobrar`,
      detail: `${totals(invoices, (i) => i.currency, (i) => toNumber(i.outstanding))}. ${invoices.slice(0, 3).map((i) => `${i.client_name} (${i.days_overdue} días)`).join(", ")}`,
      href: "/facturas?estado=pendientes",
    });
  }

  const closings = (closRes.data ?? []) as { period: string; status: string; adjustments_pending: number }[];
  if (prevMonth >= startDate.slice(0, 7)) {
    const prev = closings.find((c) => c.period.startsWith(prevMonth));
    if (prev?.status !== "cerrado") {
      alerts.push({
        key: "cierre-pendiente",
        tone: "info",
        title: `Falta cerrar ${monthLabel(`${prevMonth}-01`)}`,
        detail: prev?.status === "en_curso" ? "El cierre está en curso." : "Todavía no se inició el cierre.",
        href: `/cierres/${prevMonth}`,
      });
    }
  }
  const pendingAdj = closings.reduce((s, c) => s + (c.status === "cerrado" ? Number(c.adjustments_pending) : 0), 0);
  if (pendingAdj > 0) {
    alerts.push({
      key: "ajustes",
      tone: "warn",
      title: `${pendingAdj} operación(es) cargadas en meses ya cerrados`,
      detail: "Quedan como ajustes posteriores al cierre: revisalas.",
      href: "/cierres",
    });
  }

  const proj = (projRes.data ?? []) as { month: string; currency: Currency; closing: string }[];
  const negative = proj.filter((p) => toNumber(p.closing) < 0);
  if (negative.length > 0) {
    const first = negative[0];
    alerts.push({
      key: "proyeccion",
      tone: "error",
      title: `La caja proyectada queda negativa en ${monthLabel(first.month)} (${first.currency})`,
      detail: `Saldo proyectado: ${money(first.closing, first.currency)}, según compromisos y cobros pendientes.`,
      href: "/informes?tab=proyeccion",
    });
  }

  // Reserva del último cierre vs. lo disponible hoy (caja − compromisos).
  const reserve = lastClosedRes.data?.reserve as Record<string, { amount?: number }> | undefined;
  if (reserve) {
    const commit = (commitRes.data ?? []) as { currency: string; pending: string }[];
    const bal = (balRes.data ?? []) as { currency: string; balance: string }[];
    for (const cur of ["ARS", "USD"] as Currency[]) {
      const r = Number(reserve[cur]?.amount ?? 0);
      if (!r) continue;
      const available =
        bal.filter((b) => b.currency === cur).reduce((s, b) => s + toNumber(b.balance), 0) -
        commit.filter((c) => c.currency === cur).reduce((s, c) => s + toNumber(c.pending), 0);
      if (available < r) {
        alerts.push({
          key: `reserva-${cur}`,
          tone: "warn",
          title: `La reserva (${money(r, cur)}) supera lo disponible hoy`,
          detail: `Disponible: ${money(available, cur)}. Parte de la reserva está comprometida.`,
          href: "/informes",
        });
      }
    }
  }
  return alerts;
}
