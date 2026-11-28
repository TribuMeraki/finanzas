import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Amount, Card, CardTitle, EmptyState, inputClass, Label, PageHeader } from "@/components/ui";
import { getMemberNames, getPermissions, getSession } from "@/lib/data";
import { date, dateTime, todayAR, toNumber } from "@/lib/format";
import { KIND_LABEL } from "@/lib/operations";
import type { AccountBalance, Reconciliation, StatementLine } from "@/lib/types";
import { recordReconciliation } from "../../actions";

export const metadata: Metadata = { title: "Cuenta" };

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase } = await getSession();

  const [balRes, stmtRes, recRes, perms, names] = await Promise.all([
    supabase.from("v_account_balances").select("*").eq("account_id", id).maybeSingle(),
    supabase
      .from("v_account_statement")
      .select("*")
      .eq("account_id", id)
      .order("entry_date", { ascending: false })
      .order("number", { ascending: false })
      .limit(200),
    supabase.from("reconciliations").select("*").eq("account_id", id).order("as_of", { ascending: false }).order("created_at", { ascending: false }).limit(12),
    getPermissions(),
    getMemberNames(),
  ]);
  if (!balRes.data) notFound();
  const acc = balRes.data as AccountBalance;
  const lines = (stmtRes.data ?? []) as StatementLine[];
  const recs = (recRes.data ?? []) as Reconciliation[];

  return (
    <>
      <PageHeader
        title={acc.account_name}
        subtitle={
          <>
            <Link href="/cuentas" className="hover:text-zinc-100">‹ Cuentas</Link> · {acc.currency} · {acc.partner_name ?? "Meraki"}
            {acc.bank ? ` · ${acc.bank}` : ""}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="flex flex-col gap-4 md:col-span-2">
          <Card className="p-4">
            <p className="text-xs uppercase tracking-wider text-zinc-400">Saldo calculado</p>
            <Amount value={acc.balance} currency={acc.currency} className="mt-1 block text-3xl font-semibold text-zinc-50" />
            <p className="mt-1 text-xs text-zinc-500">No se edita a mano: surge de los movimientos confirmados.</p>
          </Card>

          <Card>
            <CardTitle
              action={<Link href={`/movimientos?cuenta=${id}`} className="text-xs text-zinc-400 hover:text-zinc-100">Filtrar movimientos</Link>}
            >
              Extracto
            </CardTitle>
            {lines.length === 0 ? (
              <EmptyState>Sin movimientos confirmados.</EmptyState>
            ) : (
              <ul className="divide-y divide-zinc-800/80">
                {lines.map((l) => {
                  const delta = toNumber(l.inflow) - toNumber(l.outflow);
                  return (
                    <li key={`${l.operation_id}-${l.inflow}-${l.outflow}`}>
                      <Link href={`/movimientos/${l.operation_id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-zinc-800/40">
                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-sm ${l.status === "anulado" ? "text-zinc-500 line-through" : "text-zinc-100"}`}>
                            {l.description}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-zinc-500">
                            #{l.number} · {date(l.entry_date)} · {KIND_LABEL[l.kind]}
                          </p>
                        </div>
                        <div className="text-right">
                          <Amount value={delta} signed currency={acc.currency} className="block text-sm font-medium" />
                          <Amount value={l.running_balance} currency={acc.currency} className="block text-xs text-zinc-500" />
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card className="p-4">
            <h2 className="mb-1 text-xs font-medium uppercase tracking-wider text-zinc-400">Conciliar con el banco</h2>
            <p className="mb-4 text-sm text-zinc-400">Informá el saldo real que muestra el home banking para compararlo.</p>
            <ActionForm action={recordReconciliation} submitLabel="Registrar conciliación" resetOnSuccess>
              <input type="hidden" name="account_id" value={id} />
              <div>
                <Label htmlFor="as_of">Fecha del saldo</Label>
                <input id="as_of" name="as_of" type="date" required defaultValue={todayAR()} className={inputClass} />
              </div>
              <div>
                <Label htmlFor="bank_balance">Saldo de Meraki según el banco o la app ({acc.currency})</Label>
                <input id="bank_balance" name="bank_balance" inputMode="decimal" required placeholder="0,00" className={`${inputClass} tabular-nums`} />
                <p className="mt-1 text-xs text-zinc-500">Sólo la parte que pertenece a Meraki, sin dinero personal.</p>
              </div>
              <div>
                <Label htmlFor="note">Nota</Label>
                <input id="note" name="note" maxLength={300} className={inputClass} placeholder="Ej.: comisión bancaria" />
              </div>
              {perms.can("ajustar_conciliacion") ? (
                <label className="flex items-start gap-2 text-sm text-zinc-300">
                  <input type="checkbox" name="adjust" className="mt-1 h-4 w-4 accent-emerald-500" />
                  Si hay diferencia, registrar un ajuste para igualar (requiere nota).
                </label>
              ) : null}
            </ActionForm>
          </Card>

          <Card>
            <CardTitle>Conciliaciones</CardTitle>
            {recs.length === 0 ? (
              <p className="px-4 pb-4 text-sm text-zinc-500">Todavía no se concilió esta cuenta.</p>
            ) : (
              <ul className="divide-y divide-zinc-800/80 text-sm">
                {recs.map((r) => (
                  <li key={r.id} className="px-4 py-3">
                    <div className="flex justify-between">
                      <span className="text-zinc-300">{date(r.as_of)}</span>
                      {toNumber(r.difference) === 0 ? (
                        <span className="text-emerald-400">Sin diferencia</span>
                      ) : (
                        <Amount value={r.difference} signed currency={acc.currency} />
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      Banco <Amount value={r.bank_balance} currency={acc.currency} /> · Sistema <Amount value={r.computed_balance} currency={acc.currency} />
                    </p>
                    <p className="text-xs text-zinc-500">
                      {names[r.created_by] ?? "—"} · {dateTime(r.created_at)}
                      {r.adjustment_operation_id ? (
                        <>
                          {" · "}
                          <Link href={`/movimientos/${r.adjustment_operation_id}`} className="text-emerald-400">ajuste</Link>
                        </>
                      ) : null}
                    </p>
                    {r.note ? <p className="text-xs text-zinc-400">{r.note}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
