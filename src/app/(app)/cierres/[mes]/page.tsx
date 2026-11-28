import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { ConfirmForm } from "@/components/confirm";
import {
  AdjustmentsSection,
  CashSection,
  FullReport,
  IncomeExpenseSection,
  InvoicesSection,
  ObligationsSection,
  PartnersSection,
  ReceivablesSection,
  ReserveSection,
  Stat,
} from "@/components/report-view";
import { Amount, Card, inputClass, Label, Notice, PageHeader } from "@/components/ui";
import { addMonths, monthLabel } from "@/lib/commitments";
import { getMemberNames, getPermissions, getSession, getStartDate } from "@/lib/data";
import { date, dateTime, todayAR, type Currency } from "@/lib/format";
import {
  CLOSING_STATUS_LABEL,
  CLOSING_STEPS,
  getPeriodReport,
  isMonth,
  monthStart,
  reportCurrencies,
  type PeriodAdjustment,
  type PeriodReconciliation,
  type PeriodReport,
  type StepKey,
} from "@/lib/reports";
import { recordReconciliation } from "../../actions";
import { closePeriod, markStep, reopenPeriod, reviewAdjustment, setReserve, startClosing, unmarkStep } from "../actions";

export const metadata: Metadata = { title: "Cierre mensual" };

const fmt2 = (v: number | string) => Number(v).toFixed(2).replace(".", ",");

export default async function ClosingPage({
  params,
  searchParams,
}: {
  params: Promise<{ mes: string }>;
  searchParams: Promise<{ error?: string; cerrado?: string }>;
}) {
  const { mes } = await params;
  const sp = await searchParams;
  if (!isMonth(mes)) notFound();
  const { supabase } = await getSession();
  const period = monthStart(mes);
  const [{ report, closing, frozen, error }, perms, names, startDate, recRes] = await Promise.all([
    getPeriodReport(mes),
    getPermissions(),
    getMemberNames(),
    getStartDate(),
    supabase.rpc("period_reconciliation", { p_period: period }),
  ]);
  if (!report) {
    return (
      <>
        <PageHeader title={`Cierre de ${monthLabel(period)}`} />
        <Notice tone="error">{error ?? "No se pudo calcular el informe."}</Notice>
      </>
    );
  }
  const recs = (recRes.data ?? []) as PeriodReconciliation[];
  const canClose = perms.can("cerrar_periodos");
  const canAdjust = perms.can("ajustar_conciliacion");
  const today = todayAR();
  const ended = report.end < today;
  const beforeStart = mes < startDate.slice(0, 7);
  const status = closing?.status ?? "sin_iniciar";
  const steps = closing?.steps ?? {};
  const allDone = CLOSING_STEPS.every((s) => steps[s.key]);
  const curs = reportCurrencies(report);

  const adjRes = closing?.status === "cerrado"
    ? await supabase.from("v_period_adjustments").select("*").eq("closing_id", closing.id).order("id")
    : { data: [] };
  const adjustments = (adjRes.data ?? []) as PeriodAdjustment[];

  const nav = (
    <div className="mb-4 flex items-center justify-between gap-2">
      <Link href={`/cierres/${addMonths(mes, -1)}`} className="rounded-xl border border-zinc-800 px-3 py-2 text-sm text-zinc-300">‹</Link>
      <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
        <Link href={`/cierres/${mes}/informe`} className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-200 hover:bg-zinc-800">Informe</Link>
        <a href={`/exportar/${mes}/pdf`} className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-200 hover:bg-zinc-800">PDF</a>
        <a href={`/exportar/${mes}/excel`} className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-200 hover:bg-zinc-800">Excel</a>
      </div>
      <Link href={`/cierres/${addMonths(mes, 1)}`} className="rounded-xl border border-zinc-800 px-3 py-2 text-sm text-zinc-300">›</Link>
    </div>
  );

  const header = (
    <PageHeader
      title={`Cierre de ${monthLabel(period)}`}
      subtitle={
        <>
          <Link href="/cierres" className="hover:text-zinc-100">‹ Cierres</Link> · {CLOSING_STATUS_LABEL[status]}
          {frozen ? " · informe congelado" : " · informe preliminar (se recalcula)"}
        </>
      }
    />
  );

  // ---------------- Mes cerrado ----------------
  if (closing?.status === "cerrado") {
    return (
      <>
        {header}
        {nav}
        <div className="mb-4 flex flex-col gap-2">
          {sp.cerrado ? <Notice tone="ok">Mes cerrado. El saldo final queda como saldo inicial del mes siguiente.</Notice> : null}
          <Notice tone="ok">
            Cerrado por {names[closing.closed_by ?? ""] ?? "—"} el {dateTime(closing.closed_at)}. El informe no cambia: lo que se cargue después con
            fecha de este mes aparece abajo como ajuste posterior y pasa al saldo inicial del mes siguiente.
            {closing.notes ? <> Nota: {closing.notes}</> : null}
          </Notice>
          {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}
        </div>

        {adjustments.length > 0 ? (
          <Card className="mb-4 p-4">
            <h2 className="mb-1 text-xs font-medium uppercase tracking-wider text-zinc-400">Ajustes posteriores al cierre</h2>
            <p className="mb-3 text-sm text-zinc-400">Operaciones con fecha de este mes (o anterior) cargadas después de cerrarlo.</p>
            <ul className="divide-y divide-zinc-800/80">
              {adjustments.map((a) => (
                <li key={a.id} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <Link href={`/movimientos/${a.operation_id}`} className="min-w-0 text-sm text-zinc-100 hover:text-emerald-300">
                      #{a.operation_number} · {a.description}
                      <span className="block text-xs text-zinc-500">
                        Fecha {date(a.entry_date)} · cargada {dateTime(a.posted_at)} por {names[a.created_by ?? ""] ?? "—"}
                      </span>
                    </Link>
                    <span className="shrink-0 text-right text-sm">
                      {Object.entries(a.cash_effect).map(([c, v]) => (
                        <Amount key={c} value={v} currency={c} signed className="block" />
                      ))}
                      {Object.keys(a.cash_effect).length === 0 ? <span className="text-xs text-zinc-500">no mueve caja</span> : null}
                    </span>
                  </div>
                  {a.reviewed_at ? (
                    <p className="mt-1 text-xs text-emerald-300/80">
                      Revisado por {names[a.reviewed_by ?? ""] ?? "—"} el {dateTime(a.reviewed_at)}: {a.review_note}
                    </p>
                  ) : canClose ? (
                    <div className="mt-2">
                      <ActionForm action={reviewAdjustment} submitLabel="Marcar como revisado" className="flex flex-col gap-2 md:flex-row md:items-end">
                        <input type="hidden" name="adjustment_id" value={a.id} />
                        <div className="flex-1">
                          <Label htmlFor={`rn-${a.id}`}>Nota de revisión</Label>
                          <input id={`rn-${a.id}`} name="note" required minLength={3} maxLength={300} className={inputClass} placeholder="Ej.: gasto real de este mes, cargado tarde" />
                        </div>
                      </ActionForm>
                    </div>
                  ) : (
                    <p className="mt-1 text-xs text-amber-300">Pendiente de revisión por un administrador</p>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <FullReport r={report} />

        {canClose ? (
          <Card className="mt-4 p-4">
            <h2 className="mb-1 text-xs font-medium uppercase tracking-wider text-zinc-400">Reabrir el mes</h2>
            <p className="mb-3 text-sm text-zinc-400">
              Sólo si hace falta rehacer el cierre. Se reabre el último mes cerrado; este informe queda en el historial y se inicia un cierre nuevo.
            </p>
            <ActionForm action={reopenPeriod} submitLabel="Reabrir" confirmMessage="¿Reabrir este mes?">
              <input type="hidden" name="closing_id" value={closing.id} />
              <div>
                <Label htmlFor="reason">Motivo</Label>
                <input id="reason" name="reason" required minLength={3} maxLength={300} className={inputClass} />
              </div>
            </ActionForm>
          </Card>
        ) : null}
      </>
    );
  }

  // ---------------- Mes abierto ----------------
  const stepState = (key: StepKey) => steps[key];
  const markForm = (key: StepKey, noteLabel = "Nota (opcional)", noteRequired = false) =>
    closing && canClose ? (
      <ActionForm action={markStep} submitLabel="Marcar como revisado" className="mt-3 flex flex-col gap-3">
        <input type="hidden" name="closing_id" value={closing.id} />
        <input type="hidden" name="step" value={key} />
        <div>
          <Label htmlFor={`note-${key}`}>{noteLabel}</Label>
          <input id={`note-${key}`} name="note" maxLength={500} required={noteRequired} className={inputClass} />
        </div>
      </ActionForm>
    ) : null;

  const step = (n: number, key: StepKey, body: ReactNode, form: ReactNode = markForm(key)) => {
    const s = stepState(key);
    return (
      <Card key={key} className="scroll-mt-4 p-0" >
        <div id={key} className="flex items-start gap-3 px-4 pt-4">
          <span
            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
              s ? "bg-emerald-500 text-zinc-950" : "bg-zinc-800 text-zinc-300"
            }`}
          >
            {s ? "✓" : n}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-medium text-zinc-50">{CLOSING_STEPS[n - 1].title}</h2>
            {s ? (
              <p className="mt-0.5 text-xs text-emerald-300/80">
                Revisado por {names[s.by] ?? "—"} el {dateTime(s.at)}
                {s.note ? ` · ${s.note}` : ""}
              </p>
            ) : null}
          </div>
          {s && closing && canClose ? (
            <ConfirmForm action={unmarkStep} title="¿Desmarcar este paso?">
              <input type="hidden" name="closing_id" value={closing.id} />
              <input type="hidden" name="step" value={key} />
              <input type="hidden" name="month" value={mes} />
              <button className="text-xs text-zinc-400 hover:text-zinc-100">Desmarcar</button>
            </ConfirmForm>
          ) : null}
        </div>
        <div className="px-4 pt-3 pb-4">
          {body}
          {!s ? form : null}
        </div>
      </Card>
    );
  };

  const cobros = report.flows.filter((f) => f.kind === "cobro");
  const diffs = recs.filter((r) => r.difference !== null && Number(r.difference) !== 0);
  const missing = recs.filter((r) => !r.reconciliation_id);

  return (
    <>
      {header}
      {nav}
      <div className="mb-4 flex flex-col gap-2">
        {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}
        {beforeStart ? <Notice>Este mes es anterior al inicio del registro: no se cierra.</Notice> : null}
        {!ended && !beforeStart ? (
          <Notice>El mes todavía no terminó. Podés ver el informe preliminar; el cierre se hace a partir del {date(addDay(report.end))}.</Notice>
        ) : null}
        {report.checks.pending_operations > 0 ? (
          <Link href="/movimientos?estado=pendientes">
            <Notice tone="warn">
              Hay {report.checks.pending_operations} movimiento(s) del mes en borrador o pendientes: no cuentan en el informe hasta confirmarlos.
            </Notice>
          </Link>
        ) : null}
        {!closing && ended && !beforeStart ? (
          canClose ? (
            <Card className="p-4">
              <p className="mb-3 text-sm text-zinc-300">El cierre es una revisión de 10 pasos. No crea ingresos ni egresos: al final congela el informe.</p>
              <ConfirmForm action={startClosing} title={`¿Iniciar el cierre de ${monthLabel(period)}?`}>
                <input type="hidden" name="month" value={mes} />
                <button className="h-11 rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-zinc-950">Iniciar cierre</button>
              </ConfirmForm>
            </Card>
          ) : (
            <Notice>Todavía no se inició el cierre de este mes. Mientras tanto, cada socio puede informar el saldo real de sus cuentas (paso 3).</Notice>
          )
        ) : null}
      </div>

      {ended && !beforeStart ? (
        <div className="flex flex-col gap-4">
          {step(
            1,
            "facturas_cobros",
            <>
              <div className="mb-3 grid grid-cols-2 gap-3">
                {curs.map((c) => (
                  <Stat key={c} label={`Cobrado en el mes ${c}`}>
                    <Amount value={cobros.filter((f) => f.currency === c).reduce((s, f) => s + f.net, 0)} currency={c} />
                  </Stat>
                ))}
              </div>
              <InvoicesSection r={report} />
              <p className="mt-2 text-xs text-zinc-500"><Link href="/facturas" className="text-emerald-400">Ver facturas y cobros</Link></p>
            </>,
          )}
          {step(
            2,
            "gastos_proveedores",
            <>
              <IncomeExpenseSection r={report} />
              <p className="mt-2 text-xs text-zinc-500">
                <Link href="/movimientos" className="text-emerald-400">Ver movimientos</Link> ·{" "}
                <Link href="/compromisos" className="text-emerald-400">Proveedores y vencimientos</Link>
              </p>
            </>,
          )}
          {step(
            3,
            "saldos_reales",
            <>
              <p className="mb-3 text-sm text-zinc-400">
                Cada socio informa el saldo real de Meraki en su cuenta al {date(report.end)} (sólo la parte de Meraki, sin dinero personal).
              </p>
              <ul className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800">
                {recs.map((r) => (
                  <li key={r.account_id} className="px-3 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm text-zinc-100">{r.name}{r.partner_name ? <span className="text-zinc-500"> · {r.partner_name}</span> : null}</p>
                        <p className="text-xs text-zinc-500">
                          Calculado <Amount value={r.computed} currency={r.currency} />
                          {r.reconciliation_id ? (
                            <> · banco <Amount value={r.bank_balance} currency={r.currency} /> ({names[r.reconciled_by ?? ""] ?? "—"})</>
                          ) : null}
                        </p>
                      </div>
                      {r.reconciliation_id ? (
                        Number(r.difference) === 0 ? (
                          <span className="shrink-0 text-xs text-emerald-400">Coincide</span>
                        ) : (
                          <Amount value={r.difference} currency={r.currency} signed className="shrink-0 text-sm" />
                        )
                      ) : (
                        <span className="shrink-0 text-xs text-amber-300">Falta</span>
                      )}
                    </div>
                    {!stepState("saldos_reales") ? (
                      <ActionForm action={recordReconciliation} submitLabel="Informar saldo" resetOnSuccess className="mt-2 flex flex-col gap-2 md:flex-row md:items-end">
                        <input type="hidden" name="account_id" value={r.account_id} />
                        <input type="hidden" name="as_of" value={report.end} />
                        <div className="flex-1">
                          <Label htmlFor={`bb-${r.account_id}`}>Saldo real al {date(report.end)} ({r.currency})</Label>
                          <input id={`bb-${r.account_id}`} name="bank_balance" inputMode="decimal" required placeholder="0,00" className={`${inputClass} tabular-nums`} />
                        </div>
                        <div className="flex-1">
                          <Label htmlFor={`bn-${r.account_id}`}>Nota</Label>
                          <input id={`bn-${r.account_id}`} name="note" maxLength={300} className={inputClass} />
                        </div>
                      </ActionForm>
                    ) : null}
                  </li>
                ))}
              </ul>
              {missing.length > 0 && closing && canClose ? (
                <p className="mt-2 text-xs text-amber-300">Para marcar este paso faltan: {missing.map((m) => m.name).join(", ")}.</p>
              ) : null}
            </>,
          )}
          {step(
            4,
            "diferencias",
            <>
              {missing.length > 0 ? (
                <p className="text-sm text-zinc-400">Primero completá el paso 3.</p>
              ) : diffs.length === 0 ? (
                <p className="text-sm text-emerald-300">Sin diferencias: los saldos reales coinciden con los calculados.</p>
              ) : (
                <ul className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800">
                  {diffs.map((r) => (
                    <li key={r.account_id} className="px-3 py-3">
                      <p className="text-sm text-zinc-100">
                        {r.name}: diferencia <Amount value={r.difference} currency={r.currency} signed />
                      </p>
                      <p className="text-xs text-zinc-500">
                        Banco <Amount value={r.bank_balance} currency={r.currency} /> · calculado <Amount value={r.computed} currency={r.currency} />
                        {r.note ? ` · ${r.note}` : ""}
                      </p>
                      <p className="mt-1 text-xs text-zinc-400">
                        Si falta cargar algo (un gasto, un cobro), cargalo con fecha del mes y la diferencia se corrige sola. Si no,
                        {canAdjust ? " registrá un ajuste:" : " un administrador puede registrar un ajuste, o explicá la diferencia en la nota del paso."}
                      </p>
                      {canAdjust ? (
                        <ActionForm action={recordReconciliation} submitLabel="Registrar ajuste" className="mt-2 flex flex-col gap-2 md:flex-row md:items-end" confirmMessage="¿Registrar el ajuste de conciliación?">
                          <input type="hidden" name="account_id" value={r.account_id} />
                          <input type="hidden" name="as_of" value={report.end} />
                          <input type="hidden" name="bank_balance" value={fmt2(r.bank_balance ?? 0)} />
                          <input type="hidden" name="adjust" value="on" />
                          <div className="flex-1">
                            <Label htmlFor={`adj-${r.account_id}`}>Motivo del ajuste</Label>
                            <input id={`adj-${r.account_id}`} name="note" required minLength={3} maxLength={300} className={inputClass} placeholder="Ej.: comisión bancaria no registrada" />
                          </div>
                        </ActionForm>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </>,
            markForm("diferencias", diffs.length > 0 ? "Explicá por qué quedan diferencias" : "Nota (opcional)", diffs.length > 0),
          )}
          {step(
            5,
            "sueldos_adicionales",
            <>
              <PartnersSection r={report} />
              <div className="mt-3">
                <ObligationsSection r={report} filter={(k) => k === "sueldo" || k === "adicional_rodaje"} />
              </div>
              <p className="mt-2 text-xs text-zinc-500">
                <Link href={`/sueldos?periodo=${mes}`} className="text-emerald-400">Sueldos del mes</Link> ·{" "}
                <Link href="/rodajes" className="text-emerald-400">Rodajes</Link>
              </p>
            </>,
          )}
          {step(
            6,
            "cuotas_compromisos",
            <>
              <ObligationsSection r={report} filter={(k) => k !== "sueldo" && k !== "adicional_rodaje"} />
              <p className="mt-2 text-xs text-zinc-500"><Link href="/compromisos" className="text-emerald-400">Ver compromisos</Link></p>
            </>,
          )}
          {step(7, "por_cobrar", <ReceivablesSection r={report} />)}
          {step(
            8,
            "caja_reserva",
            <>
              <CashSection r={report} />
              <div className="mt-3">
                <ReserveSection r={report} />
              </div>
            </>,
            closing && canClose ? (
              <ActionForm action={setReserve} submitLabel="Confirmar caja y reserva" className="mt-3 flex flex-col gap-3">
                <input type="hidden" name="closing_id" value={closing.id} />
                {curs.map((c: Currency) => (
                  <div key={c}>
                    <Label htmlFor={`res-${c}`}>Reserva acumulada al cierre ({c})</Label>
                    <input
                      id={`res-${c}`}
                      name={`reserve_${c}`}
                      inputMode="decimal"
                      defaultValue={fmt2(report.reserve.proposal[c].proposed)}
                      className={`${inputClass} tabular-nums`}
                    />
                    <p className="mt-1 text-xs text-zinc-500">
                      Propuesta: <Amount value={report.reserve.proposal[c].proposed} currency={c} />. No puede superar la caja (
                      <Amount value={report.reserve.proposal[c].cash} currency={c} />).
                    </p>
                  </div>
                ))}
                <div>
                  <Label htmlFor="res-note">Nota (obligatoria si cambiás la propuesta)</Label>
                  <input id="res-note" name="note" maxLength={500} className={inputClass} />
                </div>
              </ActionForm>
            ) : null,
          )}
          {step(
            9,
            "informe",
            <>
              <p className="text-sm text-zinc-400">
                Revisá el informe completo antes de cerrar. Mientras el mes esté abierto es preliminar y se recalcula con cada cambio.
              </p>
              <div className="mt-3 flex flex-wrap gap-2 text-sm">
                <Link href={`/cierres/${mes}/informe`} className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-200 hover:bg-zinc-800">Ver informe</Link>
                <a href={`/exportar/${mes}/pdf`} className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-200 hover:bg-zinc-800">Descargar PDF</a>
                <a href={`/exportar/${mes}/excel`} className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-200 hover:bg-zinc-800">Descargar Excel</a>
              </div>
            </>,
          )}

          <Card className="p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-sm font-semibold text-zinc-300">10</span>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-medium text-zinc-50">Cerrar el período y conservar el saldo inicial del mes siguiente</h2>
                <p className="mt-1 text-sm text-zinc-400">
                  Congela el informe. No crea ingresos ni egresos. Después se puede seguir operando; lo que se cargue con fecha de este mes
                  queda como ajuste posterior, auditado.
                </p>
                {closing && canClose ? (
                  allDone ? (
                    <div className="mt-3">
                      <ActionForm action={closePeriod} submitLabel={`Cerrar ${monthLabel(period)}`} confirmMessage={`¿Cerrar ${monthLabel(period)}?`}>
                        <input type="hidden" name="closing_id" value={closing.id} />
                        <input type="hidden" name="month" value={mes} />
                        <div>
                          <Label htmlFor="notes">Nota del cierre (opcional)</Label>
                          <input id="notes" name="notes" maxLength={500} className={inputClass} />
                        </div>
                      </ActionForm>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-amber-300">
                      Faltan {CLOSING_STEPS.filter((s) => !steps[s.key]).length} paso(s) para poder cerrar.
                    </p>
                  )
                ) : null}
              </div>
            </div>
          </Card>

          {closing && canClose ? (
            <Card className="p-4">
              <h2 className="mb-1 text-xs font-medium uppercase tracking-wider text-zinc-400">Descartar este cierre en curso</h2>
              <ActionForm action={reopenPeriod} submitLabel="Descartar" confirmMessage="¿Descartar el cierre en curso?">
                <input type="hidden" name="closing_id" value={closing.id} />
                <div>
                  <Label htmlFor="discard">Motivo</Label>
                  <input id="discard" name="reason" required minLength={3} maxLength={300} className={inputClass} />
                </div>
              </ActionForm>
            </Card>
          ) : null}
        </div>
      ) : (
        <PreliminaryReport r={report} />
      )}
    </>
  );
}

function PreliminaryReport({ r }: { r: PeriodReport }) {
  return (
    <div className="flex flex-col gap-4">
      <CashSection r={r} />
      <IncomeExpenseSection r={r} />
      <ReserveSection r={r} />
      <AdjustmentsSection r={r} />
      <p className="text-center text-sm">
        <Link href={`/cierres/${r.period.slice(0, 7)}/informe`} className="text-emerald-400">Ver el informe completo</Link>
      </p>
    </div>
  );
}

function addDay(d: string): string {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
}
