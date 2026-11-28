import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { ObligationBadge, ObligationList } from "@/components/obligation-list";
import { PaymentForm } from "@/components/payment-form";
import { Amount, Card, CardTitle, EmptyState, inputClass, Label, PageHeader } from "@/components/ui";
import { addMonths, monthLabel } from "@/lib/commitments";
import { getMasterData, getPermissions, getSession, getStartDate } from "@/lib/data";
import { date, todayAR, toNumber } from "@/lib/format";
import type { ObligationView } from "@/lib/types";
import { setSalary } from "../compromisos/actions";

export const metadata: Metadata = { title: "Sueldos" };

const fmt2 = (v: string | null) => (v ? Number(v).toFixed(2).replace(".", ",") : "");

export default async function SalariesPage({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  const sp = await searchParams;
  const today = todayAR();
  const ym = sp.periodo && /^\d{4}-\d{2}$/.test(sp.periodo) ? sp.periodo : today.slice(0, 7);
  const period = `${ym}-01`;
  const { supabase, member } = await getSession();
  const [{ accounts, partners }, perms, startDate, curRes, histRes] = await Promise.all([
    getMasterData(),
    getPermissions(),
    getStartDate(),
    supabase.from("v_obligations").select("*").eq("kind", "sueldo").eq("period", period).is("voided_at", null),
    supabase.from("v_obligations").select("*").eq("kind", "sueldo").is("voided_at", null).neq("period", period)
      .order("period", { ascending: false }).limit(48),
  ]);
  const current = (curRes.data ?? []) as ObligationView[];
  const history = (histRes.data ?? []) as ObligationView[];
  const canSet = perms.can("gestionar_sueldos");
  const active = partners.filter((p) => p.active);
  const pendingHistory = history.filter((h) => h.state !== "pagado");

  return (
    <>
      <PageHeader
        title="Sueldos"
        subtitle="Importe acordado por socio y por mes, pagos parciales y adelantos"
      />
      <div className="mb-4 flex items-center justify-between gap-2">
        <Link href={`/sueldos?periodo=${addMonths(ym, -1)}`} className="rounded-xl border border-zinc-800 px-3 py-2 text-sm text-zinc-300">‹</Link>
        <p className="text-base font-medium capitalize text-zinc-50">{monthLabel(period)}</p>
        <Link href={`/sueldos?periodo=${addMonths(ym, 1)}`} className="rounded-xl border border-zinc-800 px-3 py-2 text-sm text-zinc-300">›</Link>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {active.map((p) => {
          const obs = current.filter((o) => o.partner_id === p.id);
          const main = obs.find((o) => o.currency === "ARS") ?? obs[0] ?? null;
          const myAcc = accounts.find((a) => a.active && a.currency === (main?.currency ?? "ARS") && a.partner_id === member?.partner_id)?.id ?? null;
          return (
            <Card key={p.id} className="p-4">
              <div className="flex items-center justify-between">
                <p className="text-base font-medium text-zinc-50">{p.name}</p>
                {main ? <ObligationBadge state={main.state} /> : <span className="text-xs text-zinc-500">Sin acordar</span>}
              </div>
              {obs.length === 0 ? (
                <p className="mt-3 text-sm text-zinc-400">Todavía no se cargó el sueldo de este mes.</p>
              ) : (
                obs.map((o) => (
                  <Link key={o.id} href={`/compromisos/${o.id}`} className="mt-3 block">
                    <dl className="divide-y divide-zinc-800/80 rounded-xl bg-zinc-950 px-3 text-sm">
                      <div className="flex justify-between py-2">
                        <dt className="text-zinc-400">Acordado</dt>
                        <dd>{o.amount === null ? <span className="text-zinc-500">a definir</span> : <Amount value={o.amount} currency={o.currency} />}</dd>
                      </div>
                      <div className="flex justify-between py-2">
                        <dt className="text-zinc-400">Pagado</dt>
                        <dd><Amount value={o.paid} currency={o.currency} /></dd>
                      </div>
                      {toNumber(o.advances) > 0 ? (
                        <div className="flex justify-between py-2">
                          <dt className="text-zinc-400">De eso, adelantos</dt>
                          <dd><Amount value={o.advances} currency={o.currency} /></dd>
                        </div>
                      ) : null}
                      <div className="flex justify-between py-2">
                        <dt className="text-zinc-400">Pendiente</dt>
                        <dd><Amount value={o.pending} currency={o.currency} className={toNumber(o.pending) > 0 ? "text-amber-300" : ""} /></dd>
                      </div>
                      {toNumber(o.overpaid) > 0 ? (
                        <div className="flex justify-between py-2">
                          <dt className="text-zinc-400">Pagado de más</dt>
                          <dd><Amount value={o.overpaid} currency={o.currency} className="text-rose-300" /></dd>
                        </div>
                      ) : null}
                      <div className="flex justify-between py-2">
                        <dt className="text-zinc-400">Último pago</dt>
                        <dd className="text-zinc-300">{date(o.last_paid_on)}</dd>
                      </div>
                    </dl>
                  </Link>
                ))
              )}

              {canSet ? (
                <details className="mt-4 rounded-xl border border-zinc-800 p-3">
                  <summary className="cursor-pointer text-sm text-zinc-300">{main?.amount ? "Corregir sueldo acordado" : "Cargar sueldo acordado"}</summary>
                  <div className="mt-3">
                    <ActionForm action={setSalary} submitLabel="Guardar sueldo" confirmMessage={`¿Guardar el sueldo de ${p.name}?`}>
                      <input type="hidden" name="partner_id" value={p.id} />
                      <input type="hidden" name="period" value={period} />
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label htmlFor={`sa_${p.id}`}>Importe</Label>
                          <input id={`sa_${p.id}`} name="amount" required inputMode="decimal" defaultValue={fmt2(main?.amount ?? null)} className={inputClass} />
                        </div>
                        <div>
                          <Label htmlFor={`sc_${p.id}`}>Moneda</Label>
                          <select id={`sc_${p.id}`} name="currency" defaultValue={main?.currency ?? "ARS"} className={inputClass}>
                            <option value="ARS">ARS</option>
                            <option value="USD">USD</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <Label htmlFor={`sd_${p.id}`}>Fecha de pago prevista</Label>
                        <input id={`sd_${p.id}`} name="due_date" type="date" defaultValue={main?.due_date ?? ""} className={inputClass} />
                      </div>
                      <div>
                        <Label htmlFor={`sn_${p.id}`}>Nota (opcional)</Label>
                        <input id={`sn_${p.id}`} name="notes" maxLength={300} className={inputClass} />
                      </div>
                      {main?.amount ? (
                        <p className="text-xs text-zinc-500">Corregir el importe revierte el anterior y genera el nuevo; los pagos se mantienen.</p>
                      ) : null}
                    </ActionForm>
                  </div>
                </details>
              ) : null}

              {!main || main.amount === null || toNumber(main.pending) > 0 ? (
                <details className="mt-3 rounded-xl border border-zinc-800 p-3">
                  <summary className="cursor-pointer text-sm text-zinc-300">
                    {!main || main.amount === null ? "Registrar adelanto" : "Registrar pago o adelanto"}
                  </summary>
                  <div className="mt-3">
                    <PaymentForm
                      obligationId={main?.id ?? null}
                      salary={main ? undefined : { partnerId: p.id, period }}
                      currency={main?.currency ?? "ARS"}
                      suggested={main?.amount ? toNumber(main.pending) : null}
                      accounts={accounts}
                      partners={partners}
                      defaultAccountId={myAcc}
                      allowPocket={false}
                      allowAdvance
                      forceAdvance={!main || main.amount === null}
                      today={today}
                      minDate={startDate}
                      idPrefix={`pay_${p.id}`}
                      submitLabel={!main || main.amount === null ? "Registrar adelanto" : "Registrar pago"}
                    />
                  </div>
                </details>
              ) : null}
            </Card>
          );
        })}
      </div>
      {!canSet ? (
        <p className="mt-3 text-xs text-zinc-500">
          El sueldo acordado lo carga un administrador. Cada socio puede registrar los pagos que salen de su cuenta.
        </p>
      ) : null}

      <Card className="mt-4">
        <CardTitle>Otros meses con saldo</CardTitle>
        {pendingHistory.length === 0 ? (
          <EmptyState>No hay sueldos pendientes de otros meses.</EmptyState>
        ) : (
          <ObligationList items={pendingHistory} showKind={false} />
        )}
      </Card>
    </>
  );
}
