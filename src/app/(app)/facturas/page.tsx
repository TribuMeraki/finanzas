import type { Metadata } from "next";
import Link from "next/link";
import { InvoiceList } from "@/components/invoice-list";
import { Amount, ButtonLink, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui";
import { getSession } from "@/lib/data";
import { toNumber } from "@/lib/format";
import type { InvoiceView } from "@/lib/types";

export const metadata: Metadata = { title: "Facturas" };

const FILTERS = [
  { key: "pendientes", label: "Por cobrar" },
  { key: "cobradas", label: "Cobradas" },
  { key: "anuladas", label: "Anuladas" },
  { key: "todas", label: "Todas" },
];

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ estado?: string; q?: string }> }) {
  const sp = await searchParams;
  const filter = FILTERS.find((f) => f.key === sp.estado)?.key ?? "pendientes";
  const { supabase } = await getSession();
  let query = supabase.from("v_invoices").select("*").order("issue_date", { ascending: false }).limit(300);
  if (filter === "pendientes") query = query.eq("voided", false).gt("outstanding", 0);
  else if (filter === "cobradas") query = query.eq("state", "cobrada");
  else if (filter === "anuladas") query = query.eq("voided", true);
  if (sp.q) {
    const q = sp.q.replace(/[%,()]/g, " ");
    query = query.or(`number.ilike.%${q}%,project_name.ilike.%${q}%,client_name.ilike.%${q}%`);
  }
  const { data } = await query;
  const invoices = (data ?? []) as InvoiceView[];

  // Saldos por cobrar agrupados por cliente (sección 8: cuentas por cobrar por cliente).
  const byClient = new Map<string, { name: string; ARS: number; USD: number }>();
  if (filter === "pendientes") {
    for (const i of invoices) {
      const row = byClient.get(i.client_id) ?? { name: i.client_name, ARS: 0, USD: 0 };
      row[i.currency] += toNumber(i.outstanding);
      byClient.set(i.client_id, row);
    }
  }
  const total = (cur: "ARS" | "USD") => [...byClient.values()].reduce((s, r) => s + r[cur], 0);

  // Antigüedad del saldo pendiente (días de atraso desde el vencimiento, o desde la emisión si no tiene).
  const BUCKETS = [
    { label: "Al día", test: (d: number) => d === 0 },
    { label: "1 a 30 días", test: (d: number) => d >= 1 && d <= 30 },
    { label: "31 a 60 días", test: (d: number) => d >= 31 && d <= 60 },
    { label: "61 a 90 días", test: (d: number) => d >= 61 && d <= 90 },
    { label: "Más de 90 días", test: (d: number) => d > 90 },
  ];
  const aging = BUCKETS.map((b) => {
    const rows = invoices.filter((i) => toNumber(i.outstanding) > 0 && b.test(i.days_overdue ?? 0));
    return {
      label: b.label,
      count: rows.length,
      ARS: rows.filter((i) => i.currency === "ARS").reduce((s, i) => s + toNumber(i.outstanding), 0),
      USD: rows.filter((i) => i.currency === "USD").reduce((s, i) => s + toNumber(i.outstanding), 0),
    };
  });

  return (
    <>
      <PageHeader title="Facturas" subtitle="Emitidas por los socios y su cobranza" action={<ButtonLink href="/facturas/nueva">Nueva</ButtonLink>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={`/facturas?estado=${f.key}`}
            className={`rounded-full px-3 py-1.5 text-sm ${f.key === filter ? "bg-zinc-100 text-zinc-900" : "border border-zinc-800 text-zinc-300"}`}
          >
            {f.label}
          </Link>
        ))}
        <form className="ml-auto w-full md:w-auto">
          <input type="hidden" name="estado" value={filter} />
          <input
            name="q"
            defaultValue={sp.q}
            placeholder="Número, proyecto o cliente"
            className="h-10 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-200 focus:border-emerald-500 focus:outline-none md:w-64"
          />
        </form>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="md:col-span-2">
          {invoices.length === 0 ? (
            <EmptyState action={<ButtonLink href="/facturas/nueva">Registrar factura</ButtonLink>}>
              {filter === "pendientes" ? "No hay facturas pendientes de cobro." : "No hay facturas en esta lista."}
            </EmptyState>
          ) : (
            <InvoiceList invoices={invoices} showProject />
          )}
        </Card>
        {filter === "pendientes" && byClient.size > 0 ? (
          <div className="flex flex-col gap-4 self-start">
          <Card>
            <CardTitle>Antigüedad del saldo</CardTitle>
            <ul className="divide-y divide-zinc-800/80 text-sm">
              {aging.map((a, idx) => (
                <li key={a.label} className="flex justify-between gap-3 px-4 py-2.5">
                  <span className={idx >= 2 && a.count ? "text-rose-300" : "text-zinc-300"}>
                    {a.label} <span className="text-xs text-zinc-500">({a.count})</span>
                  </span>
                  <span className="flex flex-col items-end">
                    {a.ARS || !a.USD ? <Amount value={a.ARS} /> : null}
                    {a.USD ? <Amount value={a.USD} currency="USD" /> : null}
                  </span>
                </li>
              ))}
            </ul>
            <p className="px-4 pt-1 pb-4 text-xs text-zinc-500">Atraso contado desde el vencimiento, o desde la emisión si la factura no tiene vencimiento.</p>
          </Card>
          <Card>
            <CardTitle>Por cobrar por cliente</CardTitle>
            <ul className="divide-y divide-zinc-800/80 text-sm">
              {[...byClient.values()]
                .sort((a, b) => b.ARS - a.ARS || b.USD - a.USD)
                .map((r) => (
                  <li key={r.name} className="flex justify-between gap-3 px-4 py-2.5">
                    <span className="truncate text-zinc-300">{r.name}</span>
                    <span className="flex flex-col items-end">
                      {r.ARS ? <Amount value={r.ARS} /> : null}
                      {r.USD ? <Amount value={r.USD} currency="USD" /> : null}
                    </span>
                  </li>
                ))}
              <li className="flex justify-between gap-3 px-4 py-2.5 font-semibold">
                <span className="text-zinc-200">Total</span>
                <span className="flex flex-col items-end text-amber-300">
                  {total("ARS") ? <Amount value={total("ARS")} /> : null}
                  {total("USD") ? <Amount value={total("USD")} currency="USD" /> : null}
                </span>
              </li>
            </ul>
          </Card>
          </div>
        ) : null}
      </div>
    </>
  );
}
