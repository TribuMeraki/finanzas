import type { Metadata } from "next";
import Link from "next/link";
import { OperationList } from "@/components/operation-list";
import { ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { getMasterData, getSession } from "@/lib/data";
import { KIND_LABEL } from "@/lib/operations";
import type { Operation, OperationKind } from "@/lib/types";

export const metadata: Metadata = { title: "Movimientos" };

const selectClass =
  "h-10 rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-200 focus:border-emerald-500 focus:outline-none";

type Search = { cuenta?: string; tipo?: string; estado?: string; mes?: string; q?: string; limite?: string };

export default async function MovementsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const { supabase } = await getSession();
  const { accounts, partners } = await getMasterData();
  const limit = Math.min(Number(sp.limite) || 50, 500);

  let query = supabase
    .from("operations")
    .select("*")
    .order("effective_date", { ascending: false })
    .order("number", { ascending: false })
    .limit(limit + 1);

  if (sp.cuenta) query = query.or(`from_account_id.eq.${sp.cuenta},to_account_id.eq.${sp.cuenta}`);
  if (sp.tipo && sp.tipo in KIND_LABEL) query = query.eq("kind", sp.tipo);
  if (sp.estado === "pendientes") query = query.in("status", ["borrador", "pendiente"]);
  else if (sp.estado === "confirmados") query = query.eq("status", "confirmado");
  else if (sp.estado === "anulados") query = query.eq("status", "anulado");
  if (sp.mes && /^\d{4}-\d{2}$/.test(sp.mes)) {
    const [y, m] = sp.mes.split("-").map(Number);
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    query = query.gte("effective_date", `${sp.mes}-01`).lte("effective_date", end);
  }
  if (sp.q) query = query.or(`description.ilike.%${sp.q.replace(/[%,()]/g, " ")}%,counterparty.ilike.%${sp.q.replace(/[%,()]/g, " ")}%`);

  const { data, error } = await query;
  const rows = (data ?? []) as Operation[];
  const hasMore = rows.length > limit;
  const ops = rows.slice(0, limit);
  const filtered = Boolean(sp.cuenta || sp.tipo || sp.estado || sp.mes || sp.q);

  const moreParams = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]);
  moreParams.set("limite", String(limit + 50));

  return (
    <>
      <PageHeader
        title="Movimientos"
        subtitle="Registro central de operaciones"
        action={
          <span className="hidden md:block">
            <ButtonLink href="/movimientos/nuevo">Registrar</ButtonLink>
          </span>
        }
      />

      <form className="mb-4 grid grid-cols-2 gap-2 md:flex md:flex-wrap" method="get">
        <input name="q" defaultValue={sp.q} placeholder="Buscar…" className={`${selectClass} col-span-2 md:w-56`} />
        <select name="cuenta" defaultValue={sp.cuenta ?? ""} className={selectClass}>
          <option value="">Todas las cuentas</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select name="tipo" defaultValue={sp.tipo ?? ""} className={selectClass}>
          <option value="">Todos los tipos</option>
          {(Object.keys(KIND_LABEL) as OperationKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <select name="estado" defaultValue={sp.estado ?? ""} className={selectClass}>
          <option value="">Todos los estados</option>
          <option value="confirmados">Confirmados</option>
          <option value="pendientes">Borradores y pendientes</option>
          <option value="anulados">Anulados</option>
        </select>
        <input type="month" name="mes" defaultValue={sp.mes} className={selectClass} />
        <button className="h-10 rounded-xl bg-zinc-800 px-4 text-sm text-zinc-100 hover:bg-zinc-700">Filtrar</button>
        {filtered ? (
          <Link href="/movimientos" className="flex h-10 items-center justify-center text-sm text-zinc-400 hover:text-zinc-100">
            Limpiar
          </Link>
        ) : null}
      </form>

      <Card>
        {error ? (
          <EmptyState>No se pudieron cargar los movimientos.</EmptyState>
        ) : ops.length === 0 ? (
          <EmptyState action={!filtered ? <ButtonLink href="/movimientos/nuevo">Registrar movimiento</ButtonLink> : undefined}>
            {filtered ? "No hay movimientos con esos filtros." : "Todavía no hay movimientos."}
          </EmptyState>
        ) : (
          <OperationList operations={ops} accounts={accounts} partners={partners} />
        )}
      </Card>
      {hasMore ? (
        <div className="mt-4 text-center">
          <Link href={`/movimientos?${moreParams}`} className="text-sm text-zinc-400 hover:text-zinc-100">
            Ver más
          </Link>
        </div>
      ) : null}
    </>
  );
}
