import type { Metadata } from "next";
import Link from "next/link";
import { Amount, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { getSession } from "@/lib/data";
import { date, toNumber } from "@/lib/format";
import type { AccountBalance } from "@/lib/types";

export const metadata: Metadata = { title: "Cuentas" };

export default async function AccountsPage() {
  const { supabase } = await getSession();
  const { data } = await supabase.from("v_account_balances").select("*").order("partner_name").order("account_name");
  const balances = (data ?? []) as AccountBalance[];
  const totals = (["ARS", "USD"] as const)
    .map((cur) => ({ cur, n: balances.filter((b) => b.currency === cur).length, total: balances.filter((b) => b.currency === cur).reduce((s, b) => s + toNumber(b.balance), 0) }))
    .filter((t) => t.n > 0);

  return (
    <>
      <PageHeader title="Cuentas" subtitle="Fondos de Meraki en cuentas de los socios y billeteras (Wise, Fiwind)" />
      <Card>
        {balances.length === 0 ? (
          <EmptyState action={<ButtonLink href="/configuracion">Crear cuentas</ButtonLink>}>No hay cuentas creadas.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-800/80">
            {balances.map((b) => {
              const diff = b.last_difference !== null ? toNumber(b.last_difference) : null;
              return (
                <li key={b.account_id}>
                  <Link href={`/cuentas/${b.account_id}`} className="flex items-center gap-3 px-4 py-4 hover:bg-zinc-800/40">
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-sm ${b.active ? "text-zinc-100" : "text-zinc-500"}`}>
                        {b.account_name} {!b.active ? "(inactiva)" : ""}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-zinc-500">
                        {b.currency} · {b.partner_name ?? "Meraki"}
                        {b.bank ? ` · ${b.bank}` : ""} ·{" "}
                        {b.last_reconciled_on ? (
                          diff === 0 ? (
                            <span className="text-emerald-400/80">conciliada al {date(b.last_reconciled_on)}</span>
                          ) : (
                            <span className="text-amber-300">diferencia de <Amount value={diff} currency={b.currency} /></span>
                          )
                        ) : (
                          "sin conciliar"
                        )}
                      </p>
                    </div>
                    <Amount value={b.balance} currency={b.currency} className="text-base font-medium text-zinc-50" />
                  </Link>
                </li>
              );
            })}
            {totals.map((t) => (
              <li key={t.cur} className="flex items-center justify-between px-4 py-4">
                <span className="text-sm font-medium text-zinc-300">Total consolidado {t.cur}</span>
                <Amount value={t.total} currency={t.cur} className="text-lg font-semibold text-zinc-50" />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
