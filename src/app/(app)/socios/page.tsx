import type { Metadata } from "next";
import Link from "next/link";
import { Amount, Card, PageHeader } from "@/components/ui";
import { getSession } from "@/lib/data";
import { toNumber } from "@/lib/format";
import type { AccountBalance, PartnerDues, PartnerPosition } from "@/lib/types";

export const metadata: Metadata = { title: "Socios" };

export default async function PartnersPage() {
  const { supabase } = await getSession();
  const [pos, bal, duesRes] = await Promise.all([
    supabase.from("v_partner_positions").select("*").order("name"),
    supabase.from("v_account_balances").select("*").order("account_name"),
    supabase.from("v_partner_dues").select("*"),
  ]);
  const dues = (duesRes.data ?? []) as PartnerDues[];
  const dueFor = (p: PartnerPosition) => dues.find((d) => d.partner_id === p.partner_id && d.currency === p.currency);
  const positions = (pos.data ?? []) as PartnerPosition[];
  const balances = (bal.data ?? []) as AccountBalance[];

  return (
    <>
      <PageHeader title="Socios" subtitle="Fondos de Meraki que custodia cada socio y lo que Meraki le debe" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {positions
          .filter(
            (p) =>
              p.currency === "ARS" ||
              balances.some((b) => b.partner_id === p.partner_id && b.currency === "USD") ||
              toNumber(p.reimbursements_due) !== 0 ||
              toNumber(p.loans_due) !== 0 ||
              toNumber(dueFor(p)?.total_due) !== 0,
          )
          .map((p) => (
          <Card key={`${p.partner_id}-${p.currency}`} className="p-4">
            <p className="text-base font-medium text-zinc-50">
              {p.name} <span className="text-xs font-normal text-zinc-500">{p.currency}</span>
            </p>
            <p className="mt-3 text-xs uppercase tracking-wider text-zinc-400">Fondos de Meraki en custodia</p>
            <Amount value={p.custody_balance} currency={p.currency} className="mt-0.5 block text-2xl font-semibold text-zinc-50" />
            <ul className="mt-2 flex flex-col gap-1">
              {balances
                .filter((b) => b.partner_id === p.partner_id && b.currency === p.currency)
                .map((b) => (
                  <li key={b.account_id}>
                    <Link href={`/cuentas/${b.account_id}`} className="flex justify-between text-xs text-zinc-400 hover:text-zinc-100">
                      <span className="truncate">{b.account_name}</span>
                      <Amount value={b.balance} currency={b.currency} />
                    </Link>
                  </li>
                ))}
            </ul>
            <dl className="mt-4 divide-y divide-zinc-800/80 border-t border-zinc-800/80 text-sm">
              <div className="flex justify-between py-2">
                <dt className="text-zinc-400">Sueldos pendientes</dt>
                <dd className={toNumber(dueFor(p)?.salaries_due) > 0 ? "text-amber-300" : "text-zinc-500"}>
                  <Amount value={dueFor(p)?.salaries_due} currency={p.currency} />
                </dd>
              </div>
              {toNumber(dueFor(p)?.advances_unassigned) > 0 ? (
                <div className="flex justify-between py-2">
                  <dt className="text-zinc-400">Adelantos sin sueldo acordado</dt>
                  <dd className="text-zinc-300">
                    <Amount value={dueFor(p)?.advances_unassigned} currency={p.currency} />
                  </dd>
                </div>
              ) : null}
              {toNumber(dueFor(p)?.salaries_overpaid) > 0 ? (
                <div className="flex justify-between py-2">
                  <dt className="text-zinc-400">Sueldo cobrado de más</dt>
                  <dd className="text-rose-300">
                    <Amount value={dueFor(p)?.salaries_overpaid} currency={p.currency} />
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between py-2">
                <dt className="text-zinc-400">Adicionales por rodaje</dt>
                <dd className={toNumber(dueFor(p)?.extras_due) > 0 ? "text-amber-300" : "text-zinc-500"}>
                  <Amount value={dueFor(p)?.extras_due} currency={p.currency} />
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-zinc-400">Reintegros pendientes</dt>
                <dd className={toNumber(p.reimbursements_due) > 0 ? "text-amber-300" : "text-zinc-500"}>
                  <Amount value={p.reimbursements_due} currency={p.currency} />
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-zinc-400">Préstamos a Meraki</dt>
                <dd className={toNumber(p.loans_due) > 0 ? "text-amber-300" : "text-zinc-500"}>
                  <Amount value={p.loans_due} currency={p.currency} />
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-zinc-400">Aportes acumulados</dt>
                <dd className="text-zinc-300">
                  <Amount value={p.contributions} currency={p.currency} />
                </dd>
              </div>
              <div className="flex justify-between py-2 font-medium">
                <dt className="text-zinc-200">Total que Meraki le debe</dt>
                <dd className={toNumber(dueFor(p)?.total_due) > 0 ? "text-amber-300" : "text-zinc-400"}>
                  <Amount value={dueFor(p)?.total_due} currency={p.currency} />
                </dd>
              </div>
            </dl>
            <div className="mt-3 flex flex-col gap-1 text-sm">
              {toNumber(dueFor(p)?.salaries_due) > 0 || toNumber(dueFor(p)?.extras_due) > 0 ? (
                <Link href={`/compromisos?tipo=${toNumber(dueFor(p)?.salaries_due) > 0 ? "sueldo" : "adicional_rodaje"}`} className="text-emerald-400">
                  Pagar sueldo o adicional ›
                </Link>
              ) : null}
              {toNumber(p.reimbursements_due) > 0 ? (
                <Link href="/movimientos/nuevo?tipo=reintegro" className="text-emerald-400">
                  Registrar reintegro ›
                </Link>
              ) : null}
              {toNumber(p.loans_due) > 0 ? (
                <Link href="/movimientos/nuevo?tipo=devolucion" className="text-emerald-400">
                  Devolver préstamo ›
                </Link>
              ) : null}
            </div>
          </Card>
        ))}
      </div>
      <p className="mt-4 text-xs text-zinc-500">
        Sueldos en <Link href="/sueldos" className="text-emerald-400">Sueldos</Link>, adicionales en{" "}
        <Link href="/rodajes" className="text-emerald-400">Rodajes</Link>. Los fondos en custodia son de Meraki, no del socio.
      </p>
    </>
  );
}
