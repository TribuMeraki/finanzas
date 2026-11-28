import type { Metadata } from "next";
import Link from "next/link";
import { ObligationList } from "@/components/obligation-list";
import { Amount, ButtonLink, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui";
import { OBLIGATION_KIND_LABEL, syncRecurring } from "@/lib/commitments";
import { getSession } from "@/lib/data";
import { toNumber, type Currency } from "@/lib/format";
import type { CommitmentSummary, ObligationKind, ObligationView, PartnerDues } from "@/lib/types";

export const metadata: Metadata = { title: "Compromisos" };

const KINDS: ObligationKind[] = ["sueldo", "adicional_rodaje", "cuota", "gasto_recurrente", "proveedor"];
const STATES = [
  { key: "pendientes", label: "Pendientes" },
  { key: "pagados", label: "Pagados" },
  { key: "todos", label: "Todos" },
] as const;

const chip = (active: boolean) =>
  `shrink-0 rounded-full px-3 py-1.5 text-xs ${active ? "bg-zinc-100 text-zinc-950" : "border border-zinc-800 text-zinc-400 hover:text-zinc-100"}`;

export default async function CommitmentsPage({ searchParams }: { searchParams: Promise<{ tipo?: string; estado?: string }> }) {
  const sp = await searchParams;
  const tipo = KINDS.find((k) => k === sp.tipo) ?? null;
  const estado = STATES.find((s) => s.key === sp.estado)?.key ?? "pendientes";
  await syncRecurring();
  const { supabase } = await getSession();

  let q = supabase.from("v_obligations").select("*");
  if (tipo) q = q.eq("kind", tipo);
  if (estado === "pendientes") q = q.is("voided_at", null).not("state", "eq", "pagado");
  if (estado === "pagados") q = q.eq("state", "pagado");
  q = q.order("due_date", { ascending: estado === "pendientes", nullsFirst: false }).order("number", { ascending: false }).limit(300);

  const [listRes, sumRes, duesRes] = await Promise.all([
    q,
    supabase.from("v_commitments_summary").select("*"),
    supabase.from("v_partner_dues").select("*").order("name"),
  ]);
  const items = (listRes.data ?? []) as ObligationView[];
  const summary = (sumRes.data ?? []) as CommitmentSummary[];
  const dues = ((duesRes.data ?? []) as PartnerDues[]).filter(
    (d) => toNumber(d.reimbursements_due) > 0 || toNumber(d.loans_due) > 0,
  );
  const total = (cur: Currency) => summary.filter((s) => s.currency === cur).reduce((s, x) => s + toNumber(x.pending), 0);
  const hasUsd = summary.some((s) => s.currency === "USD");
  const href = (t: string | null, e: string) => {
    const p = new URLSearchParams();
    if (t) p.set("tipo", t);
    if (e !== "pendientes") p.set("estado", e);
    const s = p.toString();
    return `/compromisos${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <PageHeader
        title="Compromisos"
        subtitle="Todo lo que Meraki tiene que pagar: no es egreso hasta que se paga"
        action={<ButtonLink href="/compromisos/nuevo">Nuevo vencimiento</ButtonLink>}
      />

      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wider text-zinc-400">Total comprometido</p>
          <Amount value={total("ARS")} className="mt-1 block text-2xl font-semibold text-amber-300" />
          {hasUsd ? <Amount value={total("USD")} currency="USD" className="block text-base text-amber-300" /> : null}
          <p className="mt-1 text-xs text-zinc-500">Incluye reintegros y préstamos de socios.</p>
        </Card>
        <Card className="md:col-span-2">
          <ul className="divide-y divide-zinc-800/80">
            {summary.length === 0 ? (
              <li className="px-4 py-4 text-sm text-zinc-400">No hay compromisos pendientes.</li>
            ) : (
              summary
                .slice()
                .sort((a, b) => toNumber(b.pending) - toNumber(a.pending))
                .map((s) => (
                  <li key={`${s.kind}-${s.currency}`} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <span className="min-w-0 text-sm text-zinc-300">
                      {OBLIGATION_KIND_LABEL[s.kind]}
                      <span className="ml-1 text-xs text-zinc-500">
                        {s.items} {s.overdue ? `· ${s.overdue} vencido(s)` : ""}
                      </span>
                    </span>
                    <Amount value={s.pending} currency={s.currency} className="text-sm text-amber-300" />
                  </li>
                ))
            )}
          </ul>
        </Card>
      </div>

      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        <Link href="/sueldos" className="rounded-xl border border-zinc-800 px-3 py-2 text-zinc-300 hover:text-zinc-50">Sueldos ›</Link>
        <Link href="/rodajes" className="rounded-xl border border-zinc-800 px-3 py-2 text-zinc-300 hover:text-zinc-50">Rodajes ›</Link>
        <Link href="/recurrentes" className="rounded-xl border border-zinc-800 px-3 py-2 text-zinc-300 hover:text-zinc-50">Gastos recurrentes ›</Link>
        <Link href="/equipamiento" className="rounded-xl border border-zinc-800 px-3 py-2 text-zinc-300 hover:text-zinc-50">Equipamiento y cuotas ›</Link>
      </div>

      <div className="-mx-4 mb-2 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
        <Link href={href(null, estado)} className={chip(!tipo)}>Todos</Link>
        {KINDS.map((k) => (
          <Link key={k} href={href(k, estado)} className={chip(tipo === k)}>
            {OBLIGATION_KIND_LABEL[k]}
          </Link>
        ))}
      </div>
      <div className="mb-3 flex gap-2">
        {STATES.map((s) => (
          <Link key={s.key} href={href(tipo, s.key)} className={chip(estado === s.key)}>
            {s.label}
          </Link>
        ))}
      </div>

      <Card className="mb-4">
        {items.length === 0 ? (
          <EmptyState>No hay compromisos con este filtro.</EmptyState>
        ) : (
          <ObligationList items={items} showKind={!tipo} />
        )}
      </Card>

      {dues.length > 0 && (!tipo || estado !== "pagados") ? (
        <Card>
          <CardTitle>Reintegros y préstamos de socios</CardTitle>
          <ul className="divide-y divide-zinc-800/80">
            {dues.map((d) => (
              <li key={`${d.partner_id}-${d.currency}`} className="px-4 py-3 text-sm">
                <p className="text-zinc-100">{d.name}</p>
                {toNumber(d.reimbursements_due) > 0 ? (
                  <Link href="/movimientos/nuevo?tipo=reintegro" className="mt-1 flex justify-between text-zinc-400 hover:text-zinc-100">
                    <span>Reintegro de gastos de bolsillo · registrar ›</span>
                    <Amount value={d.reimbursements_due} currency={d.currency} className="text-amber-300" />
                  </Link>
                ) : null}
                {toNumber(d.loans_due) > 0 ? (
                  <Link href="/movimientos/nuevo?tipo=devolucion" className="mt-1 flex justify-between text-zinc-400 hover:text-zinc-100">
                    <span>Préstamo a Meraki · devolver ›</span>
                    <Amount value={d.loans_due} currency={d.currency} className="text-amber-300" />
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
