import Link from "next/link";
import type { ReactNode } from "react";
import { OBLIGATION_KIND_LABEL, OBLIGATION_KIND_SINGULAR } from "@/lib/commitments";
import { date, type Currency } from "@/lib/format";
import { FLOW_LABEL, reportCurrencies, sumBy, type PeriodReport } from "@/lib/reports";
import type { ObligationKind } from "@/lib/types";
import { Amount, Card, CardTitle } from "./ui";

// ---------------------------------------------------------------------
// Piezas genéricas
// ---------------------------------------------------------------------
type Col<T> = { label: string; render: (row: T) => ReactNode; align?: "right"; className?: string };

/** Tabla con desplazamiento horizontal propio (no desborda la página en el celular). */
export function DataTable<T>({ rows, cols, empty = "Sin datos.", footer }: { rows: T[]; cols: Col<T>[]; empty?: string; footer?: ReactNode }) {
  if (rows.length === 0) return <p className="px-4 pb-4 text-sm text-zinc-500">{empty}</p>;
  return (
    <div className="overflow-x-auto px-4 pb-3">
      <table className="w-full min-w-max text-sm">
        <thead>
          <tr className="border-b border-zinc-800 text-left text-xs text-zinc-500">
            {cols.map((c) => (
              <th key={c.label} className={`py-2 pr-4 font-normal last:pr-0 ${c.align === "right" ? "text-right" : ""}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/60">
          {rows.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => (
                <td key={c.label} className={`py-2 pr-4 align-top last:pr-0 ${c.align === "right" ? "text-right tabular-nums" : "text-zinc-200"} ${c.className ?? ""}`}>
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer}
      </table>
    </div>
  );
}

export function Stat({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs uppercase tracking-wider text-zinc-500">{label}</p>
      <div className="mt-0.5 text-base font-semibold text-zinc-50">{children}</div>
      {hint ? <p className="text-xs text-zinc-500">{hint}</p> : null}
    </div>
  );
}

function Money({ v, cur, className = "" }: { v: number | null | undefined; cur: Currency; className?: string }) {
  if (v === null || v === undefined) return <span className="text-zinc-600">—</span>;
  return <Amount value={v} currency={cur} className={className} />;
}

// ---------------------------------------------------------------------
// Secciones del informe del período
// ---------------------------------------------------------------------
export function CashSection({ r }: { r: PeriodReport }) {
  const curs = reportCurrencies(r);
  return (
    <Card>
      <CardTitle>Caja inicial y final</CardTitle>
      <div className="grid grid-cols-2 gap-4 px-4 pb-4 md:grid-cols-4">
        {r.cash
          .filter((c) => curs.includes(c.currency))
          .map((c) => (
            <div key={c.currency} className="col-span-2 grid grid-cols-2 gap-3 md:col-span-4 md:grid-cols-4">
              <Stat
                label={`Caja inicial ${c.currency}`}
                hint={
                  c.opening_closed !== null && c.opening_closed !== c.opening ? (
                    <>
                      Según el cierre anterior: <Amount value={c.opening_closed} currency={c.currency} /> (ajustes posteriores:{" "}
                      <Amount value={c.opening - c.opening_closed} currency={c.currency} signed />)
                    </>
                  ) : c.opening_closed !== null ? (
                    "Igual al saldo final del cierre anterior"
                  ) : undefined
                }
              >
                <Amount value={c.opening} currency={c.currency} />
              </Stat>
              <Stat label="Entradas">
                <Amount value={c.inflows} currency={c.currency} className="text-emerald-300" />
              </Stat>
              <Stat label="Salidas">
                <Amount value={c.outflows} currency={c.currency} className="text-rose-300" />
              </Stat>
              <Stat label={`Caja final ${c.currency}`} hint={c.bank_total !== null ? <>Según bancos: <Amount value={c.bank_total} currency={c.currency} /></> : "Sin saldos reales informados"}>
                <Amount value={c.closing} currency={c.currency} />
              </Stat>
            </div>
          ))}
      </div>
      <DataTable
        rows={r.accounts}
        cols={[
          { label: "Cuenta", render: (a) => <>{a.name}{a.partner_name ? <span className="text-zinc-500"> · {a.partner_name}</span> : null}</> },
          { label: "Inicial", align: "right", render: (a) => <Money v={a.opening} cur={a.currency} /> },
          { label: "Entradas", align: "right", render: (a) => <Money v={a.inflows} cur={a.currency} /> },
          { label: "Salidas", align: "right", render: (a) => <Money v={a.outflows} cur={a.currency} /> },
          { label: "Final", align: "right", render: (a) => <Money v={a.closing} cur={a.currency} className="font-medium text-zinc-50" /> },
          { label: "Banco", align: "right", render: (a) => <Money v={a.bank_balance} cur={a.currency} /> },
          {
            label: "Diferencia",
            align: "right",
            render: (a) =>
              a.difference === null ? <span className="text-zinc-600">sin conciliar</span> : a.difference === 0 ? <span className="text-emerald-400">0</span> : <Amount value={a.difference} currency={a.currency} signed />,
          },
        ]}
      />
    </Card>
  );
}

export function FlowsSection({ r }: { r: PeriodReport }) {
  return (
    <Card>
      <CardTitle>Movimientos de caja del mes</CardTitle>
      <p className="px-4 pb-2 text-xs text-zinc-500">Por tipo de operación, netos de anulaciones. Las transferencias entre cuentas no cambian el total.</p>
      <DataTable
        rows={r.flows}
        empty="Sin movimientos de caja en el mes."
        cols={[
          { label: "Concepto", render: (f) => FLOW_LABEL[f.kind] ?? f.kind },
          { label: "Moneda", render: (f) => f.currency },
          { label: "Neto", align: "right", render: (f) => <Amount value={f.net} currency={f.currency} signed /> },
        ]}
      />
    </Card>
  );
}

export function IncomeExpenseSection({ r }: { r: PeriodReport }) {
  const curs = reportCurrencies(r);
  return (
    <Card>
      <CardTitle>Ingresos y egresos del período</CardTitle>
      <p className="px-4 pb-2 text-xs text-zinc-500">
        Devengados en el libro mayor: una factura cuenta como ingreso al emitirse y un sueldo como gasto al acordarse.
      </p>
      {curs.map((cur) => {
        const res = r.result.find((x) => x.currency === cur);
        const rows = r.income_expense.filter((x) => x.currency === cur);
        return (
          <div key={cur} className="pb-2">
            <div className="grid grid-cols-3 gap-3 px-4 pb-3">
              <Stat label={`Ingresos ${cur}`}><Amount value={res?.income ?? 0} currency={cur} className="text-emerald-300" /></Stat>
              <Stat label="Gastos"><Amount value={res?.expenses ?? 0} currency={cur} className="text-rose-300" /></Stat>
              <Stat label="Resultado"><Amount value={res?.result ?? 0} currency={cur} signed /></Stat>
            </div>
            <DataTable
              rows={rows}
              empty="Sin ingresos ni gastos."
              cols={[
                { label: "Cuenta", render: (x) => x.name },
                { label: "Tipo", render: (x) => (x.type === "ingreso" ? "Ingreso" : "Gasto") },
                { label: "Importe", align: "right", render: (x) => <Amount value={x.amount} currency={cur} /> },
              ]}
            />
          </div>
        );
      })}
    </Card>
  );
}

export function PartnersSection({ r }: { r: PeriodReport }) {
  return (
    <Card>
      <CardTitle>Resumen por socio</CardTitle>
      <p className="px-4 pb-2 text-xs text-zinc-500">
        Fondos de Meraki que custodia cada socio, lo que facturó y cobró, sus sueldos y adicionales del mes y lo que Meraki le debe al cierre.
      </p>
      <DataTable
        rows={r.partners}
        cols={[
          { label: "Socio", render: (p) => <>{p.name} <span className="text-zinc-500">{p.currency}</span></> },
          { label: "Custodia inicial", align: "right", render: (p) => <Amount value={p.custody_opening} currency={p.currency} /> },
          { label: "Custodia final", align: "right", render: (p) => <Amount value={p.custody_closing} currency={p.currency} /> },
          { label: "Facturó", align: "right", render: (p) => <Amount value={p.invoiced} currency={p.currency} /> },
          { label: "Cobró en su cuenta", align: "right", render: (p) => <Amount value={p.collected} currency={p.currency} /> },
          { label: "Sueldo gen./pag.", align: "right", render: (p) => <><Amount value={p.salary_accrued} currency={p.currency} /> / <Amount value={p.salary_paid} currency={p.currency} /></> },
          { label: "Adicional gen./pag.", align: "right", render: (p) => <><Amount value={p.extras_accrued} currency={p.currency} /> / <Amount value={p.extras_paid} currency={p.currency} /></> },
          { label: "Meraki le debe", align: "right", render: (p) => <Amount value={p.owed_total} currency={p.currency} className={p.owed_total > 0 ? "text-amber-300" : ""} /> },
        ]}
      />
    </Card>
  );
}

export function ProjectsSection({ r }: { r: PeriodReport }) {
  return (
    <Card>
      <CardTitle>Resumen por proyecto</CardTitle>
      <p className="px-4 pb-2 text-xs text-zinc-500">
        Resultado preliminar = facturado − costos directos imputados − adicionales de rodaje. No incluye sueldos ni gastos generales sin distribuir.
      </p>
      <DataTable
        rows={r.projects}
        empty="Sin proyectos con movimiento."
        cols={[
          { label: "Proyecto", render: (p) => <Link href={`/proyectos/${p.project_id}`} className="hover:text-emerald-300">{p.name}<span className="text-zinc-500"> · {p.client}</span></Link> },
          { label: "Facturado mes", align: "right", render: (p) => <Amount value={p.invoiced_period} currency={p.currency} /> },
          { label: "Cobrado mes", align: "right", render: (p) => <Amount value={p.collected_period} currency={p.currency} /> },
          { label: "Costos mes", align: "right", render: (p) => <Amount value={p.costs_period + p.extras_period} currency={p.currency} /> },
          { label: "Facturado total", align: "right", render: (p) => <Amount value={p.invoiced_total} currency={p.currency} /> },
          { label: "Costos total", align: "right", render: (p) => <Amount value={p.costs_total + p.extras_total} currency={p.currency} /> },
          { label: "Por cobrar", align: "right", render: (p) => <Amount value={p.receivable} currency={p.currency} className={p.receivable > 0 ? "text-amber-300" : ""} /> },
          { label: "Resultado prelim.", align: "right", render: (p) => <Amount value={p.result_prelim} currency={p.currency} signed /> },
        ]}
      />
    </Card>
  );
}

export function InvoicesSection({ r }: { r: PeriodReport }) {
  return (
    <Card>
      <CardTitle>Facturas emitidas en el mes</CardTitle>
      <DataTable
        rows={r.invoices}
        empty="No se emitieron facturas en el mes."
        cols={[
          { label: "Número", render: (i) => <span className={i.voided ? "text-zinc-500 line-through" : ""}>{i.number}</span> },
          { label: "Fecha", render: (i) => date(i.issue_date) },
          { label: "Cliente", render: (i) => <>{i.client}<span className="text-zinc-500"> · {i.project}</span></> },
          { label: "Emisor", render: (i) => i.issuer },
          { label: "Importe", align: "right", render: (i) => <Amount value={i.amount} currency={i.currency} className={i.voided ? "text-zinc-500 line-through" : ""} /> },
        ]}
      />
    </Card>
  );
}

export function ReceivablesSection({ r }: { r: PeriodReport }) {
  const curs = reportCurrencies(r);
  return (
    <Card>
      <CardTitle>Cuentas por cobrar al cierre</CardTitle>
      <p className="px-4 pb-2 text-xs text-zinc-500">
        Total:{" "}
        {curs.map((c, i) => (
          <span key={c}>{i ? " · " : ""}<Amount value={sumBy(r.receivables, c, (x) => x.currency, (x) => x.outstanding)} currency={c} /></span>
        ))}
        . No es dinero disponible hasta que se cobra.
      </p>
      <DataTable
        rows={r.receivables}
        empty="Sin facturas pendientes de cobro al cierre."
        cols={[
          { label: "Cliente", render: (i) => <>{i.client}<span className="text-zinc-500"> · {i.project}</span></> },
          { label: "Factura", render: (i) => <Link href={`/facturas/${i.invoice_id}`} className="hover:text-emerald-300">{i.number}</Link> },
          { label: "Emitida", render: (i) => date(i.issue_date) },
          { label: "Atraso", align: "right", render: (i) => (i.days_overdue > 0 ? <span className="text-rose-300">{i.days_overdue} días</span> : "—") },
          { label: "Pendiente", align: "right", render: (i) => <Amount value={i.outstanding} currency={i.currency} className="text-amber-300" /> },
        ]}
      />
    </Card>
  );
}

export function ObligationsSection({ r, filter }: { r: PeriodReport; filter?: (kind: string) => boolean }) {
  const items = r.obligations.filter((o) => !filter || filter(o.kind));
  const curs = reportCurrencies(r);
  const kinds = Array.from(new Set(items.map((o) => o.kind)));
  const liabilities = r.partner_liabilities.filter((l) => l.reimbursements !== 0 || l.loans !== 0);
  return (
    <Card>
      <CardTitle>Obligaciones pendientes al cierre</CardTitle>
      <ul className="grid grid-cols-1 gap-x-6 px-4 pb-2 text-sm md:grid-cols-2">
        {kinds.map((k) =>
          curs.map((c) => {
            const v = sumBy(items.filter((o) => o.kind === k), c, (o) => o.currency, (o) => o.pending);
            return v ? (
              <li key={`${k}-${c}`} className="flex justify-between border-b border-zinc-800/60 py-2">
                <span className="text-zinc-400">{OBLIGATION_KIND_LABEL[k as ObligationKind] ?? k}</span>
                <Amount value={v} currency={c} className="text-amber-300" />
              </li>
            ) : null;
          }),
        )}
        {!filter
          ? liabilities.map((l) => (
              <li key={`${l.partner_id}-${l.currency}`} className="flex justify-between border-b border-zinc-800/60 py-2">
                <span className="text-zinc-400">Reintegros y préstamos · {l.partner_name}</span>
                <Amount value={l.reimbursements + l.loans} currency={l.currency} className="text-amber-300" />
              </li>
            ))
          : null}
      </ul>
      <DataTable
        rows={items}
        empty="Sin obligaciones pendientes."
        cols={[
          { label: "#", render: (o) => <Link href={`/compromisos/${o.obligation_id}`} className="text-zinc-400 hover:text-emerald-300">{o.number}</Link> },
          { label: "Detalle", render: (o) => <>{o.description}<span className="text-zinc-500"> · {OBLIGATION_KIND_SINGULAR[o.kind as ObligationKind] ?? o.kind}</span></> },
          { label: "Vence", render: (o) => <span className={o.overdue ? "text-rose-300" : ""}>{date(o.due_date)}</span> },
          { label: "Pagado", align: "right", render: (o) => <Amount value={o.paid} currency={o.currency} /> },
          { label: "Pendiente", align: "right", render: (o) => <Amount value={o.pending} currency={o.currency} className="text-amber-300" /> },
        ]}
      />
    </Card>
  );
}

export function ReserveSection({ r }: { r: PeriodReport }) {
  const curs = reportCurrencies(r);
  const conf = r.reserve.confirmed;
  return (
    <Card>
      <CardTitle>Reserva acumulada</CardTitle>
      <p className="px-4 pb-2 text-xs text-zinc-500">
        La reserva es parte de la caja (una clasificación), no dinero adicional. Propuesta = reserva anterior + resultado del mes, entre 0 y lo disponible.
      </p>
      <DataTable
        rows={curs.map((c) => ({ c, p: r.reserve.proposal[c], a: conf?.[c]?.amount }))}
        cols={[
          { label: "Moneda", render: (x) => x.c },
          { label: "Anterior", align: "right", render: (x) => <Amount value={x.p.opening} currency={x.c} /> },
          { label: "Resultado mes", align: "right", render: (x) => <Amount value={x.p.result} currency={x.c} signed /> },
          { label: "Disponible", align: "right", render: (x) => <Amount value={x.p.available} currency={x.c} /> },
          { label: "Propuesta", align: "right", render: (x) => <Amount value={x.p.proposed} currency={x.c} /> },
          { label: "Confirmada", align: "right", render: (x) => (x.a === undefined ? <span className="text-zinc-600">—</span> : <Amount value={x.a} currency={x.c} className="font-medium text-emerald-300" />) },
        ]}
      />
      {conf?.note ? <p className="px-4 pb-4 text-xs text-zinc-400">Nota: {conf.note}</p> : null}
    </Card>
  );
}

export function AdjustmentsSection({ r }: { r: PeriodReport }) {
  if (r.adjustments.length === 0) return null;
  return (
    <Card>
      <CardTitle>Ajustes posteriores al cierre</CardTitle>
      <p className="px-4 pb-2 text-xs text-zinc-500">
        Operaciones con fecha de este mes cargadas después del cierre. El informe congelado no cambia: se reflejan en el saldo inicial del mes siguiente.
      </p>
      <DataTable
        rows={r.adjustments}
        cols={[
          { label: "#", render: (a) => <Link href={`/movimientos/${a.operation_id}`} className="text-zinc-400 hover:text-emerald-300">{a.operation_number}</Link> },
          { label: "Fecha", render: (a) => date(a.entry_date) },
          { label: "Detalle", render: (a) => a.description },
          {
            label: "Efecto en caja",
            align: "right",
            render: (a) =>
              Object.entries(a.cash_effect).length === 0
                ? "—"
                : Object.entries(a.cash_effect).map(([c, v]) => <Amount key={c} value={v} currency={c} signed className="block" />),
          },
          { label: "Revisado", render: (a) => (a.reviewed ? <span className="text-emerald-400">Sí</span> : <span className="text-amber-300">Pendiente</span>) },
        ]}
      />
    </Card>
  );
}

export function ChecksSection({ r }: { r: PeriodReport }) {
  const ok = (b: boolean) => (b ? <span className="text-emerald-400">✓</span> : <span className="text-rose-400">✗</span>);
  return (
    <Card className="p-4 text-sm text-zinc-300">
      <h2 className="mb-2 text-xs font-medium uppercase tracking-wider text-zinc-400">Verificaciones</h2>
      <ul className="space-y-1">
        <li>{ok(r.checks.cash_identity)} Caja inicial + entradas − salidas = caja final, en cada moneda</li>
        <li>{ok(r.checks.flows_match)} Los movimientos por tipo explican toda la variación de caja</li>
        <li>{ok(r.checks.ledger_balanced)} Todos los asientos del libro mayor están equilibrados</li>
        <li>
          {ok(r.checks.pending_operations === 0)}{" "}
          {r.checks.pending_operations === 0 ? "No hay movimientos en borrador o pendientes en el mes" : `${r.checks.pending_operations} movimiento(s) del mes en borrador o pendientes (no cuentan)`}
        </li>
      </ul>
    </Card>
  );
}

/** El informe completo del período, en el orden de la sección 7. */
export function FullReport({ r }: { r: PeriodReport }) {
  return (
    <div className="flex flex-col gap-4">
      <CashSection r={r} />
      <IncomeExpenseSection r={r} />
      <FlowsSection r={r} />
      <PartnersSection r={r} />
      <ProjectsSection r={r} />
      <InvoicesSection r={r} />
      <ReceivablesSection r={r} />
      <ObligationsSection r={r} />
      <ReserveSection r={r} />
      <AdjustmentsSection r={r} />
      <ChecksSection r={r} />
    </div>
  );
}
