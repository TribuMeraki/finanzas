import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OperationList } from "@/components/operation-list";
import { Amount, Card, CardTitle, EmptyState, Notice, PageHeader } from "@/components/ui";
import { getMasterData, getPermissions, getSession, getStartDate } from "@/lib/data";
import { date, todayAR, toNumber } from "@/lib/format";
import { INVOICE_STATE_LABEL, INVOICE_STATE_STYLE } from "@/lib/projects";
import type { InvoiceView, Operation } from "@/lib/types";
import { CollectionForm } from "../collection-form";

export const metadata: Metadata = { title: "Factura" };

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ nueva?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, member } = await getSession();
  const { data } = await supabase.from("v_invoices").select("*").eq("id", id).maybeSingle();
  if (!data) notFound();
  const inv = data as InvoiceView;

  const [{ accounts, partners, categories }, perms, startDate, opsRes] = await Promise.all([
    getMasterData(),
    getPermissions(),
    getStartDate(),
    supabase.from("operations").select("*").eq("invoice_id", id).order("effective_date", { ascending: false }).order("number", { ascending: false }),
  ]);
  const ops = (opsRes.data ?? []) as Operation[];
  const outstanding = toNumber(inv.outstanding);
  const isIssuer = member?.partner_id === inv.issuer_partner_id;
  const ownAccounts = accounts.filter((a) => a.partner_id === member?.partner_id && a.currency === inv.currency && a.active);
  // Un socio carga cobros de sus facturas o de dinero que entró a su cuenta.
  const canCollect = perms.isAdmin || isIssuer || ownAccounts.length > 0;
  const minDate = inv.issue_date > startDate ? inv.issue_date : startDate;

  const rows: [string, React.ReactNode][] = [
    ["Proyecto", <Link key="p" href={`/proyectos/${inv.project_id}?tab=facturacion`} className="text-emerald-300 hover:underline">{inv.project_name}</Link>],
    ["Cliente", inv.client_name],
    ["Emitida por", inv.issuer_name],
    ["Fecha de emisión", date(inv.issue_date)],
    ["Vencimiento", inv.due_date ? date(inv.due_date) : "—"],
    ["Corresponde a", inv.concept ?? "Otro concepto"],
    ...(inv.description ? ([["Nota", inv.description]] as [string, React.ReactNode][]) : []),
    ["Cobrado", <Amount key="c" value={inv.collected} currency={inv.currency} className="text-emerald-300" />],
    ...(toNumber(inv.bank_fees) > 0
      ? ([
          ["Descontado por el banco", <Amount key="f" value={inv.bank_fees} currency={inv.currency} />],
          ["Neto acreditado", <Amount key="n" value={inv.net_received} currency={inv.currency} />],
        ] as [string, React.ReactNode][])
      : []),
    ["Saldo por cobrar", <Amount key="o" value={inv.outstanding} currency={inv.currency} className={outstanding > 0 ? "text-amber-300" : ""} />],
    ...(inv.days_outstanding !== null
      ? ([
          [
            "Antigüedad",
            `${inv.days_outstanding} día(s) desde la emisión${inv.days_overdue ? ` · ${inv.days_overdue} de atraso` : ""}`,
          ],
        ] as [string, React.ReactNode][])
      : []),
  ];

  return (
    <>
      <PageHeader
        title={`Factura ${inv.number}`}
        subtitle={
          <Link href="/facturas" className="hover:text-zinc-100">
            ‹ Facturas
          </Link>
        }
      />
      <div className="mb-4 flex flex-col gap-2">
        {sp.nueva ? <Notice tone="ok">Factura registrada. No cambió la caja: queda por cobrar hasta que registres el cobro.</Notice> : null}
        {inv.voided ? <Notice tone="warn">Factura anulada: no cuenta como facturado ni como saldo por cobrar.</Notice> : null}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="flex flex-col gap-4 md:col-span-2">
          <Card className="p-4">
            <div className="flex items-center justify-between">
              <Amount value={inv.amount} currency={inv.currency} className="text-3xl font-semibold text-zinc-50" />
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${INVOICE_STATE_STYLE[inv.state]}`}>{INVOICE_STATE_LABEL[inv.state]}</span>
            </div>
            <dl className="mt-4 divide-y divide-zinc-800/80 text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 py-2.5">
                  <dt className="text-zinc-500">{k}</dt>
                  <dd className="text-right text-zinc-200">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-zinc-500">
              Asiento, comprobante y anulación en el{" "}
              <Link href={`/movimientos/${inv.operation_id}`} className="text-emerald-400 hover:underline">
                movimiento #{inv.operation_number}
              </Link>
              . Para anular una factura con cobros, primero hay que anular los cobros.
            </p>
          </Card>

          <Card>
            <CardTitle>Cobros</CardTitle>
            {ops.length === 0 ? <EmptyState>Todavía no se registraron cobros.</EmptyState> : <OperationList operations={ops} accounts={accounts} partners={partners} />}
          </Card>
        </div>

        <div>
          {!inv.voided && outstanding > 0 ? (
            <Card className="p-4">
              <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">Registrar cobro</h2>
              {canCollect ? (
                <CollectionForm
                  invoiceId={inv.id}
                  currency={inv.currency}
                  outstanding={outstanding}
                  accounts={accounts}
                  partners={partners}
                  categories={categories}
                  defaultAccountId={ownAccounts[0]?.id ?? null}
                  today={todayAR()}
                  minDate={minDate}
                />
              ) : (
                <p className="text-sm text-zinc-400">
                  El cobro lo carga quien emitió la factura ({inv.issuer_name}), quien recibió el dinero en su cuenta o un administrador.
                </p>
              )}
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
