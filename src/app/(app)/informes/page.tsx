import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Bars } from "@/components/bars";
import { DataTable } from "@/components/report-view";
import { Amount, Card, CardTitle, Notice, PageHeader } from "@/components/ui";
import { getAlerts } from "@/lib/alerts";
import { addMonths, monthLabel, OBLIGATION_KIND_SINGULAR } from "@/lib/commitments";
import { getSession, getStartDate } from "@/lib/data";
import { date, todayAR, toNumber, type Currency } from "@/lib/format";
import { getPeriodReport, isMonth, monthRange, monthShort, reportCurrencies, type PeriodReport } from "@/lib/reports";
import type { AccountBalance, InvoiceView, ObligationKind, ObligationView, PartnerDues, PartnerPosition, ProjectSummary } from "@/lib/types";

export const metadata: Metadata = { title: "Informes" };

const TABS = [
  { key: "resumen", label: "Caja" },
  { key: "facturacion", label: "Facturación" },
  { key: "proyectos", label: "Proyectos" },
  { key: "gastos", label: "Gastos" },
  { key: "socios", label: "Socios" },
  { key: "compromisos", label: "Compromisos" },
  { key: "proyeccion", label: "Proyección" },
  { key: "comparar", label: "Comparar meses" },
  { key: "alertas", label: "Alertas" },
] as const;
type Tab = (typeof TABS)[number]["key"];

type SP = { tab?: string; desde?: string; hasta?: string; a?: string; b?: string; meses?: string };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const tab: Tab = (TABS.find((t) => t.key === sp.tab)?.key ?? "resumen") as Tab;
  const today = todayAR();
  const startDate = await getStartDate();
  const first = startDate.slice(0, 7);
  const cur = today.slice(0, 7);
  // Rango por defecto: últimos 6 meses (sin ir antes del inicio del registro).
  const defFrom = [addMonths(cur, -5), first].sort()[1];
  const from = sp.desde && isMonth(sp.desde) ? sp.desde : defFrom;
  const to = sp.hasta && isMonth(sp.hasta) ? sp.hasta : cur;

  let body: ReactNode;
  switch (tab) {
    case "facturacion":
      body = await Billing(from, to);
      break;
    case "proyectos":
      body = await Projects();
      break;
    case "gastos":
      body = await Expenses(from, to);
      break;
    case "socios":
      body = await Partners(from, to);
      break;
    case "compromisos":
      body = await Commitments();
      break;
    case "proyeccion":
      body = await Projection(sp.meses === "6" ? 6 : 3);
      break;
    case "comparar":
      body = await Compare(sp.a && isMonth(sp.a) ? sp.a : addMonths(cur, -2), sp.b && isMonth(sp.b) ? sp.b : addMonths(cur, -1));
      break;
    case "alertas":
      body = await AlertsTab();
      break;
    default:
      body = await Summary(from, to);
  }
  const usesRange = ["resumen", "facturacion", "gastos", "socios"].includes(tab);

  return (
    <>
      <PageHeader title="Informes" subtitle="Consultas sobre el libro mayor, sin estimaciones: cada número se puede rastrear a sus movimientos" />
      <nav className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/informes?tab=${t.key}${usesRange ? `&desde=${from}&hasta=${to}` : ""}`}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${t.key === tab ? "bg-zinc-100 text-zinc-900" : "border border-zinc-800 text-zinc-300 hover:bg-zinc-900"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {usesRange ? (
        <form className="mb-4 flex flex-wrap items-end gap-2 text-sm" method="get">
          <input type="hidden" name="tab" value={tab} />
          <label className="flex flex-col text-xs text-zinc-400">
            Desde
            <input type="month" name="desde" defaultValue={from} className="mt-1 h-10 rounded-xl border border-zinc-800 bg-zinc-950 px-2 text-sm text-zinc-100" />
          </label>
          <label className="flex flex-col text-xs text-zinc-400">
            Hasta
            <input type="month" name="hasta" defaultValue={to} className="mt-1 h-10 rounded-xl border border-zinc-800 bg-zinc-950 px-2 text-sm text-zinc-100" />
          </label>
          <button className="h-10 rounded-xl border border-zinc-700 px-3 text-zinc-200">Ver</button>
        </form>
      ) : null}
      {body}
    </>
  );
}

// ---------------------------------------------------------------------
// Caja: balance general, por cuenta y socio, evolución mensual y reserva
// ---------------------------------------------------------------------
async function Summary(from: string, to: string) {
  const { supabase } = await getSession();
  const [balRes, posRes, evoRes] = await Promise.all([
    supabase.from("v_account_balances").select("*").order("partner_name"),
    supabase.from("v_partner_positions").select("*").order("name"),
    supabase.rpc("monthly_evolution", { p_from: `${from}-01`, p_to: `${to}-01` }),
  ]);
  const balances = (balRes.data ?? []) as AccountBalance[];
  const positions = ((posRes.data ?? []) as PartnerPosition[]).filter(
    (p) => toNumber(p.custody_balance) !== 0 || toNumber(p.reimbursements_due) !== 0 || toNumber(p.loans_due) !== 0 || p.currency === "ARS",
  );
  const evo = (evoRes.data ?? []) as { month: string; currency: Currency; cash_closing: string; income: string; expenses: string; result: string; reserve: string | null; closed: boolean }[];
  const curs: Currency[] = ["ARS", ...(balances.some((b) => b.currency === "USD") ? (["USD"] as Currency[]) : [])];
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardTitle>Balance general de caja</CardTitle>
        <div className="grid grid-cols-2 gap-4 px-4 pb-4">
          {curs.map((c) => (
            <div key={c}>
              <p className="text-xs uppercase tracking-wider text-zinc-500">Caja {c}</p>
              <Amount value={balances.filter((b) => b.currency === c).reduce((s, b) => s + toNumber(b.balance), 0)} currency={c} className="text-2xl font-semibold text-zinc-50" />
            </div>
          ))}
        </div>
        <DataTable
          rows={balances}
          cols={[
            { label: "Cuenta", render: (b) => <Link href={`/cuentas/${b.account_id}`} className="hover:text-emerald-300">{b.account_name}</Link> },
            { label: "Socio", render: (b) => b.partner_name ?? "—" },
            { label: "Saldo", align: "right", render: (b) => <Amount value={b.balance} currency={b.currency} /> },
            { label: "Última conciliación", render: (b) => (b.last_reconciled_on ? date(b.last_reconciled_on) : "—") },
            { label: "Diferencia", align: "right", render: (b) => (b.last_difference === null ? "—" : <Amount value={b.last_difference} currency={b.currency} signed />) },
          ]}
        />
      </Card>
      <Card>
        <CardTitle>Saldo por socio</CardTitle>
        <DataTable
          rows={positions}
          cols={[
            { label: "Socio", render: (p) => <>{p.name} <span className="text-zinc-500">{p.currency}</span></> },
            { label: "Fondos de Meraki que custodia", align: "right", render: (p) => <Amount value={p.custody_balance} currency={p.currency} /> },
            { label: "Reintegros a pagarle", align: "right", render: (p) => <Amount value={p.reimbursements_due} currency={p.currency} /> },
            { label: "Préstamos a devolverle", align: "right", render: (p) => <Amount value={p.loans_due} currency={p.currency} /> },
            { label: "Aportes", align: "right", render: (p) => <Amount value={p.contributions} currency={p.currency} /> },
          ]}
        />
      </Card>
      {curs.map((c) => {
        const rows = evo.filter((e) => e.currency === c);
        return (
          <Card key={c}>
            <CardTitle>Evolución mensual de caja y reserva ({c})</CardTitle>
            <p className="px-4 pb-2 text-xs text-zinc-500">Caja al último día de cada mes. La reserva es la confirmada en cada cierre (parte de esa caja).</p>
            <div className="px-4 pb-3">
              <Bars
                currency={c}
                items={rows.map((r) => ({ label: monthShort(r.month), value: toNumber(r.cash_closing), marker: r.reserve === null ? null : toNumber(r.reserve) }))}
                markerLabel="Reserva"
              />
            </div>
            <DataTable
              rows={rows}
              cols={[
                { label: "Mes", render: (r) => <Link href={`/cierres/${r.month.slice(0, 7)}`} className="capitalize hover:text-emerald-300">{monthLabel(r.month)}</Link> },
                { label: "Ingresos", align: "right", render: (r) => <Amount value={r.income} currency={c} /> },
                { label: "Gastos", align: "right", render: (r) => <Amount value={r.expenses} currency={c} /> },
                { label: "Resultado", align: "right", render: (r) => <Amount value={r.result} currency={c} signed /> },
                { label: "Caja final", align: "right", render: (r) => <Amount value={r.cash_closing} currency={c} /> },
                { label: "Reserva", align: "right", render: (r) => (r.reserve === null ? <span className="text-zinc-600">{r.closed ? "—" : "sin cerrar"}</span> : <Amount value={r.reserve} currency={c} />) },
              ]}
            />
          </Card>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------
// Facturado y cobrado por mes; cuentas por cobrar por cliente
// ---------------------------------------------------------------------
async function Billing(from: string, to: string) {
  const { supabase } = await getSession();
  const end = `${addMonths(to, 1)}-01`;
  const [invRes, colRes, openRes] = await Promise.all([
    supabase.from("v_invoices").select("issue_date, currency, amount").eq("voided", false).gte("issue_date", `${from}-01`).lt("issue_date", end),
    supabase.from("operations").select("effective_date, currency, amount").eq("kind", "cobro").eq("status", "confirmado").gte("effective_date", `${from}-01`).lt("effective_date", end),
    supabase.from("v_invoices").select("*").eq("voided", false).gt("outstanding", 0),
  ]);
  const inv = (invRes.data ?? []) as { issue_date: string; currency: Currency; amount: string }[];
  const col = (colRes.data ?? []) as { effective_date: string; currency: Currency; amount: string }[];
  const open = (openRes.data ?? []) as InvoiceView[];
  const months = monthRange(from, to);
  const curs: Currency[] = ["ARS", ...(inv.some((i) => i.currency === "USD") || col.some((c) => c.currency === "USD") || open.some((o) => o.currency === "USD") ? (["USD"] as Currency[]) : [])];
  const byClient = new Map<string, { client: string; currency: Currency; outstanding: number; overdue: number; count: number; maxDays: number }>();
  for (const o of open) {
    const k = `${o.client_name}|${o.currency}`;
    const e = byClient.get(k) ?? { client: o.client_name, currency: o.currency, outstanding: 0, overdue: 0, count: 0, maxDays: 0 };
    e.outstanding += toNumber(o.outstanding);
    if (o.state === "vencida") e.overdue += toNumber(o.outstanding);
    e.count += 1;
    e.maxDays = Math.max(e.maxDays, o.days_overdue ?? 0);
    byClient.set(k, e);
  }
  return (
    <div className="flex flex-col gap-4">
      {curs.map((c) => {
        const rows = months.map((m) => ({
          m,
          invoiced: inv.filter((i) => i.currency === c && i.issue_date.startsWith(m)).reduce((s, i) => s + toNumber(i.amount), 0),
          collected: col.filter((i) => i.currency === c && i.effective_date.startsWith(m)).reduce((s, i) => s + toNumber(i.amount), 0),
        }));
        return (
          <Card key={c}>
            <CardTitle>Facturado y cobrado por mes ({c})</CardTitle>
            <p className="px-4 pb-2 text-xs text-zinc-500">Facturas vigentes por fecha de emisión; cobros confirmados por fecha efectiva (importe bruto).</p>
            <DataTable
              rows={rows}
              cols={[
                { label: "Mes", render: (r) => <span className="capitalize">{monthLabel(`${r.m}-01`)}</span> },
                { label: "Facturado", align: "right", render: (r) => <Amount value={r.invoiced} currency={c} /> },
                { label: "Cobrado", align: "right", render: (r) => <Amount value={r.collected} currency={c} /> },
              ]}
            />
          </Card>
        );
      })}
      <Card>
        <CardTitle>Cuentas por cobrar por cliente (hoy)</CardTitle>
        <DataTable
          rows={Array.from(byClient.values()).sort((a, b) => b.outstanding - a.outstanding)}
          empty="No hay facturas pendientes de cobro."
          cols={[
            { label: "Cliente", render: (r) => r.client },
            { label: "Facturas", align: "right", render: (r) => r.count },
            { label: "Pendiente", align: "right", render: (r) => <Amount value={r.outstanding} currency={r.currency} className="text-amber-300" /> },
            { label: "Vencido", align: "right", render: (r) => <Amount value={r.overdue} currency={r.currency} className={r.overdue ? "text-rose-300" : ""} /> },
            { label: "Mayor atraso", align: "right", render: (r) => (r.maxDays ? `${r.maxDays} días` : "—") },
          ]}
        />
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------
// Costos y rentabilidad preliminar por proyecto
// ---------------------------------------------------------------------
async function Projects() {
  const { supabase } = await getSession();
  const [prjRes, extRes] = await Promise.all([
    supabase.from("v_projects").select("*").neq("status", "cancelado").order("number", { ascending: false }),
    supabase.from("v_obligations").select("project_id, currency, amount").eq("kind", "adicional_rodaje").is("voided_at", null),
  ]);
  const projects = (prjRes.data ?? []) as ProjectSummary[];
  const extras = (extRes.data ?? []) as { project_id: string; currency: Currency; amount: string }[];
  const extraOf = (p: ProjectSummary) => extras.filter((e) => e.project_id === p.id && e.currency === p.currency).reduce((s, e) => s + toNumber(e.amount), 0);
  return (
    <Card>
      <CardTitle>Costos y rentabilidad preliminar por proyecto</CardTitle>
      <p className="px-4 pb-2 text-xs text-zinc-500">
        Resultado preliminar = facturado − costos directos imputados − adicionales de rodaje del proyecto. Todavía no se distribuyen sueldos ni gastos
        generales (Drive, software, monotributos): el resultado real es menor. Costos en otra moneda no se convierten.
      </p>
      <DataTable
        rows={projects}
        empty="Sin proyectos."
        cols={[
          { label: "Proyecto", render: (p) => <Link href={`/proyectos/${p.id}`} className="hover:text-emerald-300">{p.name}<span className="text-zinc-500"> · {p.client_name}</span></Link> },
          { label: "Presupuesto", align: "right", render: (p) => (p.approved_budget ? <Amount value={p.approved_budget} currency={p.currency} /> : "—") },
          { label: "Facturado", align: "right", render: (p) => <Amount value={p.invoiced} currency={p.currency} /> },
          { label: "Cobrado", align: "right", render: (p) => <Amount value={p.collected} currency={p.currency} /> },
          { label: "Costos directos", align: "right", render: (p) => <Amount value={p.costs} currency={p.currency} /> },
          { label: "Adicionales", align: "right", render: (p) => <Amount value={extraOf(p)} currency={p.currency} /> },
          {
            label: "Resultado prelim.",
            align: "right",
            render: (p) => <Amount value={toNumber(p.invoiced) - toNumber(p.costs) - extraOf(p)} currency={p.currency} signed />,
          },
          {
            label: "Margen",
            align: "right",
            render: (p) => (toNumber(p.invoiced) > 0 ? `${Math.round(((toNumber(p.invoiced) - toNumber(p.costs) - extraOf(p)) / toNumber(p.invoiced)) * 100)}%` : "—"),
          },
          { label: "", render: (p) => (p.has_other_currency_costs ? <span className="text-xs text-amber-300">costos en otra moneda</span> : null) },
        ]}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------
// Gastos por categoría y gastos recurrentes
// ---------------------------------------------------------------------
async function Expenses(from: string, to: string) {
  const { supabase } = await getSession();
  const [catRes, recRes] = await Promise.all([
    supabase.rpc("monthly_categories", { p_from: `${from}-01`, p_to: `${to}-01` }),
    supabase.from("v_obligations").select("*").eq("kind", "gasto_recurrente").is("voided_at", null).gte("due_date", `${from}-01`).lt("due_date", `${addMonths(to, 1)}-01`).order("due_date"),
  ]);
  const cats = ((catRes.data ?? []) as { month: string; currency: Currency; type: string; name: string; amount: string }[]).filter((c) => c.type === "gasto");
  const rec = (recRes.data ?? []) as ObligationView[];
  const months = monthRange(from, to);
  const curs = Array.from(new Set(cats.map((c) => c.currency))).sort() as Currency[];
  const recNames = Array.from(new Set(rec.map((r) => r.description)));
  return (
    <div className="flex flex-col gap-4">
      {(curs.length ? curs : (["ARS"] as Currency[])).map((c) => {
        const names = Array.from(new Set(cats.filter((x) => x.currency === c).map((x) => x.name)));
        const val = (n: string, m: string) => toNumber(cats.find((x) => x.currency === c && x.name === n && x.month.startsWith(m))?.amount);
        const rows = names
          .map((n) => ({ n, total: months.reduce((s, m) => s + val(n, m), 0) }))
          .sort((a, b) => b.total - a.total);
        return (
          <Card key={c}>
            <CardTitle>Gastos por categoría ({c})</CardTitle>
            <p className="px-4 pb-2 text-xs text-zinc-500">Devengados (libro mayor), netos de anulaciones. Incluye sueldos y adicionales generados.</p>
            <div className="px-4 pb-3">
              <Bars currency={c} items={rows.map((r) => ({ label: r.n.replace(/^Gastos: /, ""), value: r.total }))} horizontal />
            </div>
            <DataTable
              rows={rows}
              empty="Sin gastos en el rango."
              cols={[
                { label: "Categoría", render: (r) => r.n.replace(/^Gastos: /, "") },
                ...months.map((m) => ({ label: monthShort(m), align: "right" as const, render: (r: { n: string }) => <Amount value={val(r.n, m)} currency={c} /> })),
                { label: "Total", align: "right", render: (r) => <Amount value={r.total} currency={c} className="font-medium text-zinc-50" /> },
              ]}
            />
          </Card>
        );
      })}
      <Card>
        <CardTitle>Gastos recurrentes</CardTitle>
        <DataTable
          rows={recNames}
          empty="Sin gastos recurrentes en el rango."
          cols={[
            { label: "Gasto", render: (n) => <Link href="/recurrentes" className="hover:text-emerald-300">{n}</Link> },
            ...months.map((m) => ({
              label: monthShort(m),
              align: "right" as const,
              render: (n: string) => {
                const o = rec.find((r) => r.description === n && r.due_date?.startsWith(m));
                if (!o) return <span className="text-zinc-600">—</span>;
                return (
                  <span className={o.state === "pagado" ? "" : o.state === "vencido" ? "text-rose-300" : "text-amber-300"}>
                    <Amount value={o.amount} currency={o.currency} />
                    {o.estimated ? "*" : ""}
                  </span>
                );
              },
            })),
          ]}
        />
        <p className="px-4 pb-4 text-xs text-zinc-500">En ámbar lo pendiente, en rojo lo vencido. * importe estimado.</p>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------
// Sueldos, adicionales, préstamos y reintegros
// ---------------------------------------------------------------------
async function Partners(from: string, to: string) {
  const { supabase } = await getSession();
  const [salRes, extRes, duesRes] = await Promise.all([
    supabase.from("v_obligations").select("*").eq("kind", "sueldo").is("voided_at", null).gte("period", `${from}-01`).lte("period", `${to}-01`).order("period"),
    supabase.from("v_obligations").select("*").eq("kind", "adicional_rodaje").is("voided_at", null).gte("due_date", `${from}-01`).lt("due_date", `${addMonths(to, 1)}-01`).order("due_date"),
    supabase.from("v_partner_dues").select("*").order("name"),
  ]);
  const sal = (salRes.data ?? []) as ObligationView[];
  const ext = (extRes.data ?? []) as ObligationView[];
  const dues = ((duesRes.data ?? []) as PartnerDues[]).filter((d) => d.currency === "ARS" || toNumber(d.total_due) !== 0);
  const extMonths = monthRange(from, to)
    .map((m) => {
      const items = ext.filter((e) => e.due_date?.startsWith(m));
      return { m, count: items.length, amount: items.reduce((s, e) => s + toNumber(e.amount), 0), paid: items.reduce((s, e) => s + toNumber(e.paid), 0), pending: items.reduce((s, e) => s + toNumber(e.pending), 0) };
    })
    .filter((r) => r.count > 0);
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardTitle>Sueldos generados, pagados y pendientes</CardTitle>
        <DataTable
          rows={sal}
          empty="Sin sueldos en el rango."
          cols={[
            { label: "Mes", render: (o) => <Link href={`/sueldos?periodo=${o.period?.slice(0, 7)}`} className="capitalize hover:text-emerald-300">{monthLabel(o.period ?? "")}</Link> },
            { label: "Socio", render: (o) => o.partner_name },
            { label: "Acordado", align: "right", render: (o) => (o.amount ? <Amount value={o.amount} currency={o.currency} /> : <span className="text-zinc-500">a definir</span>) },
            { label: "Pagado", align: "right", render: (o) => <Amount value={o.paid} currency={o.currency} /> },
            { label: "Adelantos", align: "right", render: (o) => <Amount value={o.advances} currency={o.currency} /> },
            { label: "Pendiente", align: "right", render: (o) => <Amount value={o.pending} currency={o.currency} className={toNumber(o.pending) ? "text-amber-300" : ""} /> },
          ]}
        />
      </Card>
      <Card>
        <CardTitle>Adicionales por rodaje</CardTitle>
        <DataTable
          rows={extMonths}
          empty="Sin adicionales en el rango."
          cols={[
            { label: "Mes", render: (r) => <span className="capitalize">{monthLabel(`${r.m}-01`)}</span> },
            { label: "Jornadas", align: "right", render: (r) => r.count },
            { label: "Generado", align: "right", render: (r) => <Amount value={r.amount} /> },
            { label: "Pagado", align: "right", render: (r) => <Amount value={r.paid} /> },
            { label: "Pendiente", align: "right", render: (r) => <Amount value={r.pending} className={r.pending ? "text-amber-300" : ""} /> },
          ]}
        />
      </Card>
      <Card>
        <CardTitle>Lo que Meraki le debe a cada socio (hoy)</CardTitle>
        <DataTable
          rows={dues}
          cols={[
            { label: "Socio", render: (d) => <>{d.name} <span className="text-zinc-500">{d.currency}</span></> },
            { label: "Sueldos", align: "right", render: (d) => <Amount value={d.salaries_due} currency={d.currency} /> },
            { label: "Adicionales", align: "right", render: (d) => <Amount value={d.extras_due} currency={d.currency} /> },
            { label: "Reintegros", align: "right", render: (d) => <Amount value={d.reimbursements_due} currency={d.currency} /> },
            { label: "Préstamos", align: "right", render: (d) => <Amount value={d.loans_due} currency={d.currency} /> },
            { label: "Total", align: "right", render: (d) => <Amount value={d.total_due} currency={d.currency} className="font-medium text-amber-300" /> },
          ]}
        />
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------
// Deudas con proveedores y cuotas futuras
// ---------------------------------------------------------------------
async function Commitments() {
  const { supabase } = await getSession();
  const res = await supabase.from("v_obligations").select("*").is("voided_at", null).gt("pending", 0).in("kind", ["proveedor", "cuota"]).order("due_date");
  const items = (res.data ?? []) as ObligationView[];
  const vendors = items.filter((o) => o.kind === "proveedor");
  const installments = items.filter((o) => o.kind === "cuota");
  const byMonth = new Map<string, { m: string; currency: Currency; amount: number; count: number }>();
  for (const o of installments) {
    const k = `${o.due_date?.slice(0, 7)}|${o.currency}`;
    const e = byMonth.get(k) ?? { m: o.due_date?.slice(0, 7) ?? "", currency: o.currency, amount: 0, count: 0 };
    e.amount += toNumber(o.pending);
    e.count += 1;
    byMonth.set(k, e);
  }
  const vendorTotals = new Map<string, { vendor: string; currency: Currency; pending: number; overdue: number }>();
  for (const o of vendors) {
    const k = `${o.vendor_name}|${o.currency}`;
    const e = vendorTotals.get(k) ?? { vendor: o.vendor_name ?? "—", currency: o.currency, pending: 0, overdue: 0 };
    e.pending += toNumber(o.pending);
    if (o.state === "vencido") e.overdue += toNumber(o.pending);
    vendorTotals.set(k, e);
  }
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardTitle>Deudas con proveedores</CardTitle>
        <DataTable
          rows={Array.from(vendorTotals.values()).sort((a, b) => b.pending - a.pending)}
          empty="No hay deudas con proveedores."
          cols={[
            { label: "Proveedor", render: (v) => v.vendor },
            { label: "Pendiente", align: "right", render: (v) => <Amount value={v.pending} currency={v.currency} className="text-amber-300" /> },
            { label: "Vencido", align: "right", render: (v) => <Amount value={v.overdue} currency={v.currency} className={v.overdue ? "text-rose-300" : ""} /> },
          ]}
        />
        <DataTable
          rows={vendors}
          cols={[
            { label: "Vence", render: (o) => <span className={o.state === "vencido" ? "text-rose-300" : ""}>{date(o.due_date)}</span> },
            { label: "Detalle", render: (o) => <Link href={`/compromisos/${o.id}`} className="hover:text-emerald-300">{o.description}<span className="text-zinc-500"> · {o.vendor_name}</span></Link> },
            { label: "Pendiente", align: "right", render: (o) => <Amount value={o.pending} currency={o.currency} /> },
          ]}
        />
      </Card>
      <Card>
        <CardTitle>Cuotas futuras</CardTitle>
        <p className="px-4 pb-2 text-xs text-zinc-500">Cada cuota es un compromiso hasta que se paga; recién ahí es un egreso.</p>
        <DataTable
          rows={Array.from(byMonth.values()).sort((a, b) => a.m.localeCompare(b.m))}
          empty="No hay cuotas pendientes."
          cols={[
            { label: "Mes", render: (r) => <span className="capitalize">{monthLabel(`${r.m}-01`)}</span> },
            { label: "Cuotas", align: "right", render: (r) => r.count },
            { label: "Importe", align: "right", render: (r) => <Amount value={r.amount} currency={r.currency} /> },
          ]}
        />
        <DataTable
          rows={installments}
          cols={[
            { label: "Vence", render: (o) => date(o.due_date) },
            { label: "Detalle", render: (o) => <Link href={`/compromisos/${o.id}`} className="hover:text-emerald-300">{o.description}</Link> },
            { label: "Pendiente", align: "right", render: (o) => <Amount value={o.pending} currency={o.currency} /> },
          ]}
        />
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------
// Proyección de caja
// ---------------------------------------------------------------------
async function Projection(months: 3 | 6) {
  const { supabase } = await getSession();
  const [projRes, itemsRes] = await Promise.all([
    supabase.rpc("cash_projection", { p_months: months }),
    supabase.rpc("cash_projection_items", { p_months: months }),
  ]);
  const proj = (projRes.data ?? []) as { month: string; currency: Currency; opening: string; inflows: string; outflows: string; closing: string }[];
  const items = (itemsRes.data ?? []) as { direction: string; kind: string; description: string; currency: Currency; due_date: string | null; month: string; amount: string; overdue: boolean }[];
  const curs = Array.from(new Set(proj.filter((p) => p.currency === "ARS" || toNumber(p.opening) !== 0 || toNumber(p.inflows) !== 0 || toNumber(p.outflows) !== 0).map((p) => p.currency))) as Currency[];
  const kindLabel = (k: string) => (k === "factura" ? "Cobro de factura" : k === "reintegro" ? "Reintegro a socio" : OBLIGATION_KIND_SINGULAR[k as ObligationKind] ?? k);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2 text-sm">
        {[3, 6].map((n) => (
          <Link key={n} href={`/informes?tab=proyeccion&meses=${n}`} className={`rounded-full px-3 py-1.5 ${n === months ? "bg-zinc-100 text-zinc-900" : "border border-zinc-800 text-zinc-300"}`}>
            {n} meses
          </Link>
        ))}
      </div>
      <Notice>
        Proyección simple, sin supuestos: parte de la caja de hoy, suma el saldo de las facturas por cobrar en su vencimiento y resta los compromisos
        pendientes (sueldos acordados, adicionales, cuotas, gastos recurrentes, proveedores y reintegros). Lo vencido se cuenta en el mes actual. No
        incluye sueldos todavía no acordados, presupuestos sin facturar ni préstamos de socios (no tienen fecha).
      </Notice>
      {curs.map((c) => {
        const rows = proj.filter((p) => p.currency === c);
        return (
          <Card key={c}>
            <CardTitle>Caja proyectada ({c})</CardTitle>
            <div className="px-4 pb-3">
              <Bars currency={c} items={rows.map((r) => ({ label: monthShort(r.month), value: toNumber(r.closing) }))} />
            </div>
            <DataTable
              rows={rows}
              cols={[
                { label: "Mes", render: (r) => <span className="capitalize">{monthLabel(r.month)}</span> },
                { label: "Caja inicial", align: "right", render: (r) => <Amount value={r.opening} currency={c} /> },
                { label: "Cobros esperados", align: "right", render: (r) => <Amount value={r.inflows} currency={c} className="text-emerald-300" /> },
                { label: "Pagos comprometidos", align: "right", render: (r) => <Amount value={r.outflows} currency={c} className="text-rose-300" /> },
                { label: "Caja final", align: "right", render: (r) => <Amount value={r.closing} currency={c} signed={toNumber(r.closing) < 0} className="font-medium" /> },
              ]}
            />
          </Card>
        );
      })}
      <Card>
        <CardTitle>Detalle de partidas</CardTitle>
        <DataTable
          rows={items}
          empty="Sin partidas pendientes."
          cols={[
            { label: "Mes", render: (i) => <span className="capitalize">{monthShort(i.month)}</span> },
            { label: "Fecha", render: (i) => <span className={i.overdue ? "text-rose-300" : ""}>{i.due_date ? date(i.due_date) : "sin fecha"}{i.overdue ? " (vencido)" : ""}</span> },
            { label: "Tipo", render: (i) => kindLabel(i.kind) },
            { label: "Detalle", render: (i) => i.description },
            { label: "Importe", align: "right", render: (i) => <Amount value={i.direction === "entrada" ? i.amount : -toNumber(i.amount)} currency={i.currency} signed /> },
          ]}
        />
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------
// Comparación entre períodos
// ---------------------------------------------------------------------
async function Compare(a: string, b: string) {
  const [ra, rb] = await Promise.all([getPeriodReport(a), getPeriodReport(b)]);
  const picker = (
    <form method="get" className="flex flex-wrap items-end gap-2 text-sm">
      <input type="hidden" name="tab" value="comparar" />
      <label className="flex flex-col text-xs text-zinc-400">
        Mes A
        <input type="month" name="a" defaultValue={a} className="mt-1 h-10 rounded-xl border border-zinc-800 bg-zinc-950 px-2 text-sm text-zinc-100" />
      </label>
      <label className="flex flex-col text-xs text-zinc-400">
        Mes B
        <input type="month" name="b" defaultValue={b} className="mt-1 h-10 rounded-xl border border-zinc-800 bg-zinc-950 px-2 text-sm text-zinc-100" />
      </label>
      <button className="h-10 rounded-xl border border-zinc-700 px-3 text-zinc-200">Comparar</button>
    </form>
  );
  if (!ra.report || !rb.report) {
    return (
      <div className="flex flex-col gap-4">
        {picker}
        <Notice tone="error">{ra.error ?? rb.error ?? "No se pudo calcular."}</Notice>
      </div>
    );
  }
  const A = ra.report;
  const B = rb.report;
  const curs = Array.from(new Set([...reportCurrencies(A), ...reportCurrencies(B)])) as Currency[];
  const metric = (r: PeriodReport, c: Currency) => {
    const cash = r.cash.find((x) => x.currency === c);
    const res = r.result.find((x) => x.currency === c);
    const sum = <T,>(xs: T[], cur: (t: T) => string, v: (t: T) => number) => xs.filter((x) => cur(x) === c).reduce((s, x) => s + v(x), 0);
    return {
      "Caja inicial": cash?.opening ?? 0,
      "Caja final": cash?.closing ?? 0,
      "Variación de caja": (cash?.closing ?? 0) - (cash?.opening ?? 0),
      Ingresos: res?.income ?? 0,
      Gastos: res?.expenses ?? 0,
      Resultado: res?.result ?? 0,
      Facturado: sum(r.invoices.filter((i) => !i.voided), (i) => i.currency, (i) => i.amount),
      Cobrado: sum(r.flows.filter((f) => f.kind === "cobro"), (f) => f.currency, (f) => f.net),
      "Por cobrar al cierre": sum(r.receivables, (i) => i.currency, (i) => i.outstanding),
      "Compromisos al cierre": r.reserve.proposal[c]?.commitments ?? 0,
      "Disponible al cierre": r.reserve.proposal[c]?.available ?? 0,
      Reserva: r.reserve.confirmed?.[c]?.amount ?? r.reserve.proposal[c]?.proposed ?? 0,
    } as Record<string, number>;
  };
  const label = (ym: string, frozen: boolean) => `${monthShort(ym)}${frozen ? "" : " (prelim.)"}`;
  return (
    <div className="flex flex-col gap-4">
      {picker}
      {curs.map((c) => {
        const ma = metric(A, c);
        const mb = metric(B, c);
        const catNames = Array.from(new Set([...A.income_expense, ...B.income_expense].filter((x) => x.currency === c).map((x) => `${x.type}|${x.name}`)));
        const cat = (r: PeriodReport, k: string) => r.income_expense.find((x) => x.currency === c && `${x.type}|${x.name}` === k)?.amount ?? 0;
        return (
          <Card key={c}>
            <CardTitle>
              {monthLabel(`${a}-01`)} vs {monthLabel(`${b}-01`)} ({c})
            </CardTitle>
            <DataTable
              rows={Object.keys(ma)}
              cols={[
                { label: "Concepto", render: (k) => k },
                { label: label(a, ra.frozen), align: "right", render: (k) => <Amount value={ma[k]} currency={c} /> },
                { label: label(b, rb.frozen), align: "right", render: (k) => <Amount value={mb[k]} currency={c} /> },
                { label: "Diferencia", align: "right", render: (k) => <Amount value={mb[k] - ma[k]} currency={c} signed /> },
                { label: "%", align: "right", render: (k) => (ma[k] ? `${Math.round(((mb[k] - ma[k]) / Math.abs(ma[k])) * 100)}%` : "—") },
              ]}
            />
            <p className="px-4 pt-2 text-xs uppercase tracking-wider text-zinc-500">Por categoría</p>
            <DataTable
              rows={catNames}
              empty="Sin ingresos ni gastos."
              cols={[
                { label: "Cuenta", render: (k) => k.split("|")[1] },
                { label: label(a, ra.frozen), align: "right", render: (k) => <Amount value={cat(A, k)} currency={c} /> },
                { label: label(b, rb.frozen), align: "right", render: (k) => <Amount value={cat(B, k)} currency={c} /> },
                { label: "Diferencia", align: "right", render: (k) => <Amount value={cat(B, k) - cat(A, k)} currency={c} signed /> },
              ]}
            />
          </Card>
        );
      })}
    </div>
  );
}

async function AlertsTab() {
  const alerts = await getAlerts();
  if (alerts.length === 0) return <Notice tone="ok">Sin alertas: no hay vencimientos atrasados ni pendientes de control.</Notice>;
  return (
    <div className="flex flex-col gap-2">
      {alerts.map((a) => (
        <Link key={a.key} href={a.href}>
          <Notice tone={a.tone}>
            <strong>{a.title}</strong>
            {a.detail ? <span className="block text-xs opacity-80">{a.detail}</span> : null}
          </Notice>
        </Link>
      ))}
    </div>
  );
}
