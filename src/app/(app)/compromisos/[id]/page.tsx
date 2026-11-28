import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { ObligationBadge } from "@/components/obligation-list";
import { OperationList } from "@/components/operation-list";
import { PaymentForm } from "@/components/payment-form";
import { Amount, Card, CardTitle, EmptyState, inputClass, Label, Notice, PageHeader } from "@/components/ui";
import { monthLabel, OBLIGATION_KIND_SINGULAR } from "@/lib/commitments";
import { getMasterData, getPermissions, getSession, getStartDate } from "@/lib/data";
import { date, todayAR, toNumber } from "@/lib/format";
import type { ObligationView, Operation } from "@/lib/types";
import { updateObligation, voidObligation } from "../actions";

export const metadata: Metadata = { title: "Compromiso" };

const fmt2 = (v: string | null) => (v ? Number(v).toFixed(2).replace(".", ",") : "");

export default async function ObligationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ nuevo?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, member, user } = await getSession();
  const { data } = await supabase.from("v_obligations").select("*").eq("id", id).maybeSingle();
  if (!data) notFound();
  const o = data as ObligationView;

  const [{ accounts, partners }, perms, startDate, opsRes] = await Promise.all([
    getMasterData(),
    getPermissions(),
    getStartDate(),
    supabase.from("operations").select("*").eq("obligation_id", id).order("effective_date", { ascending: false }).order("number", { ascending: false }),
  ]);
  const ops = (opsRes.data ?? []) as Operation[];
  const accrued = o.kind === "sueldo" || o.kind === "adicional_rodaje";
  const voided = o.voided_at !== null;
  const canPay = !voided && (o.amount === null || toNumber(o.pending) > 0);
  const canEdit = !voided && !accrued && (o.created_by === user.id || perms.isAdmin);
  const hasPayments = ops.some((x) => x.status !== "anulado" && (x.kind === "egreso" || x.kind === "gasto_bolsillo" || x.kind === "pago_remuneracion"));
  const myAccount = accounts.find((a) => a.active && a.currency === o.currency && a.partner_id === member?.partner_id)?.id ?? null;

  const rows: [string, ReactNode][] = [
    ["Tipo", OBLIGATION_KIND_SINGULAR[o.kind]],
    ...(o.partner_name ? ([[o.kind === "sueldo" || o.kind === "adicional_rodaje" ? "Socio" : "Socio relacionado", o.partner_name]] as [string, ReactNode][]) : []),
    ...(o.vendor_name ? ([["Proveedor", o.vendor_name]] as [string, ReactNode][]) : []),
    ...(o.project_id
      ? ([["Proyecto", <Link key="p" href={`/proyectos/${o.project_id}`} className="text-emerald-300 hover:underline">{o.project_name}</Link>]] as [string, ReactNode][])
      : []),
    ...(o.period ? ([["Período", monthLabel(o.period)]] as [string, ReactNode][]) : []),
    ["Categoría", o.category_name],
    ["Importe", o.amount === null ? "Sin acordar todavía" : <Amount key="a" value={o.amount} currency={o.currency} />],
    ...(o.estimated ? ([["", "Importe estimado: se confirma al pagar"]] as [string, ReactNode][]) : []),
    ["Pagado", <Amount key="pd" value={o.paid} currency={o.currency} />],
    ...(toNumber(o.advances) > 0 ? ([["De eso, adelantos", <Amount key="ad" value={o.advances} currency={o.currency} />]] as [string, ReactNode][]) : []),
    ["Pendiente", <Amount key="pe" value={o.pending} currency={o.currency} className={toNumber(o.pending) > 0 ? "text-amber-300" : ""} />],
    ...(toNumber(o.overpaid) > 0
      ? ([["Pagado de más", <Amount key="ov" value={o.overpaid} currency={o.currency} className="text-rose-300" />]] as [string, ReactNode][])
      : []),
    ["Vencimiento", date(o.due_date)],
    ["Último pago", date(o.last_paid_on)],
    ...(o.equipment_id
      ? ([["Equipo", <Link key="e" href="/equipamiento" className="text-emerald-300 hover:underline">{o.equipment_name} · cuota {o.installment_no}/{o.equipment_installments}</Link>]] as [string, ReactNode][])
      : []),
    ...(o.recurring_expense_id
      ? ([["Recurrencia", <Link key="r" href="/recurrentes" className="text-emerald-300 hover:underline">Ver gasto recurrente</Link>]] as [string, ReactNode][])
      : []),
    ...(o.kind === "adicional_rodaje" ? ([["Jornada", <Link key="s" href="/rodajes" className="text-emerald-300 hover:underline">Ver rodajes</Link>]] as [string, ReactNode][]) : []),
    ...(o.notes ? ([["Notas", o.notes]] as [string, ReactNode][]) : []),
  ];

  return (
    <>
      <PageHeader
        title={o.description}
        subtitle={
          <span className="flex items-center gap-2">
            <Link href="/compromisos" className="hover:text-zinc-100">‹ Compromisos</Link>
            <span>· #{o.number}</span>
            <ObligationBadge state={o.state} />
          </span>
        }
      />
      {sp.nuevo ? <div className="mb-4"><Notice tone="ok">Compromiso registrado. No es un egreso hasta que se paga.</Notice></div> : null}
      {voided ? <div className="mb-4"><Notice tone="warn">Anulado: {o.void_reason}</Notice></div> : null}
      {toNumber(o.overpaid) > 0 ? (
        <div className="mb-4">
          <Notice tone="warn">Se pagó más que el importe acordado. La diferencia la debe devolver el socio o se descuenta del próximo período.</Notice>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>Detalle</CardTitle>
          <dl className="divide-y divide-zinc-800/80 px-4 pb-2 text-sm">
            {rows.map(([k, v], i) => (
              <div key={i} className="flex justify-between gap-4 py-2">
                <dt className="text-zinc-400">{k}</dt>
                <dd className="text-right text-zinc-100">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>

        {canPay ? (
          <Card className="p-4">
            <p className="mb-3 text-sm font-medium text-zinc-200">{o.amount === null ? "Registrar adelanto" : "Registrar pago"}</p>
            <PaymentForm
              obligationId={o.id}
              currency={o.currency}
              suggested={o.amount === null ? null : toNumber(o.pending)}
              accounts={accounts}
              partners={partners}
              defaultAccountId={o.default_account_id ?? myAccount}
              allowPocket={!accrued}
              allowAdvance={o.kind === "sueldo"}
              forceAdvance={o.amount === null}
              estimated={o.estimated}
              today={todayAR()}
              minDate={startDate}
              submitLabel={o.amount === null ? "Registrar adelanto" : "Registrar pago"}
            />
          </Card>
        ) : null}
      </div>

      <Card className="mt-4">
        <CardTitle>Pagos y movimientos</CardTitle>
        {ops.length === 0 ? (
          <EmptyState>Todavía no hay pagos. {accrued ? "" : "Mientras no se pague, no es un egreso."}</EmptyState>
        ) : (
          <OperationList operations={ops} accounts={accounts} partners={partners} />
        )}
        <p className="px-4 pb-3 text-xs text-zinc-500">
          Para corregir un pago, abrilo y anulalo (queda la reversión en el historial). Los comprobantes se adjuntan en cada pago.
        </p>
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {canEdit ? (
          <Card className="p-4">
            <p className="mb-3 text-sm font-medium text-zinc-200">Corregir importe o vencimiento</p>
            <ActionForm action={updateObligation} submitLabel="Guardar cambios" confirmMessage="¿Guardar los cambios del compromiso?">
              <input type="hidden" name="id" value={o.id} />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="ed_amount">Importe ({o.currency})</Label>
                  <input id="ed_amount" name="amount" required inputMode="decimal" defaultValue={fmt2(o.amount)} className={inputClass} />
                </div>
                <div>
                  <Label htmlFor="ed_due">Vencimiento</Label>
                  <input id="ed_due" name="due_date" type="date" defaultValue={o.due_date ?? ""} className={inputClass} />
                </div>
              </div>
              <div>
                <Label htmlFor="ed_desc">Descripción</Label>
                <input id="ed_desc" name="description" defaultValue={o.description} maxLength={300} className={inputClass} />
              </div>
            </ActionForm>
          </Card>
        ) : null}
        {!voided && !hasPayments ? (
          <Card className="p-4">
            <p className="mb-1 text-sm font-medium text-zinc-200">Anular compromiso</p>
            <p className="mb-3 text-xs text-zinc-500">
              {accrued
                ? "Revierte el sueldo o adicional generado (requiere permiso de anulación). Queda en el historial."
                : "Lo anula quien lo cargó o un administrador. Queda en el historial."}
            </p>
            <ActionForm action={voidObligation} submitLabel="Anular" confirmMessage="¿Anular este compromiso?">
              <input type="hidden" name="id" value={o.id} />
              <div>
                <Label htmlFor="vo_reason">Motivo</Label>
                <input id="vo_reason" name="reason" required minLength={3} className={inputClass} />
              </div>
            </ActionForm>
          </Card>
        ) : null}
      </div>
    </>
  );
}
