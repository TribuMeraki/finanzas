import type { Metadata } from "next";
import Link from "next/link";
import { Amount, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { getSession } from "@/lib/data";
import { date, toNumber } from "@/lib/format";
import { PROJECT_STATUS_LABEL, PROJECT_STATUS_STYLE } from "@/lib/projects";
import type { ProjectStatus, ProjectSummary } from "@/lib/types";

export const metadata: Metadata = { title: "Proyectos" };

const FILTERS: { key: string; label: string; statuses: ProjectStatus[] }[] = [
  { key: "activos", label: "Activos", statuses: ["propuesta", "en_curso"] },
  { key: "finalizados", label: "Finalizados", statuses: ["finalizado"] },
  { key: "cancelados", label: "Cancelados", statuses: ["cancelado"] },
  { key: "todos", label: "Todos", statuses: ["propuesta", "en_curso", "finalizado", "cancelado"] },
];

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ estado?: string; q?: string }> }) {
  const sp = await searchParams;
  const filter = FILTERS.find((f) => f.key === sp.estado) ?? FILTERS[0];
  const { supabase } = await getSession();
  let query = supabase.from("v_projects").select("*").in("status", filter.statuses).order("number", { ascending: false });
  if (sp.q) {
    const q = sp.q.replace(/[%,()]/g, " ");
    query = query.or(`name.ilike.%${q}%,client_name.ilike.%${q}%`);
  }
  const { data } = await query;
  const projects = (data ?? []) as ProjectSummary[];

  // Totales por moneda de lo que falta cobrar en los proyectos listados.
  const toCollect = (cur: string) => projects.filter((p) => p.currency === cur).reduce((s, p) => s + toNumber(p.to_collect), 0);

  return (
    <>
      <PageHeader
        title="Proyectos"
        subtitle="Presupuesto, facturación, cobros y costos de cada trabajo"
        action={<ButtonLink href="/proyectos/nuevo">Nuevo</ButtonLink>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={`/proyectos?estado=${f.key}`}
            className={`rounded-full px-3 py-1.5 text-sm ${f.key === filter.key ? "bg-zinc-100 text-zinc-900" : "border border-zinc-800 text-zinc-300"}`}
          >
            {f.label}
          </Link>
        ))}
        <form className="ml-auto w-full md:w-auto">
          <input type="hidden" name="estado" value={filter.key} />
          <input
            name="q"
            defaultValue={sp.q}
            placeholder="Buscar proyecto o cliente"
            className="h-10 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-200 focus:border-emerald-500 focus:outline-none md:w-64"
          />
        </form>
      </div>

      {projects.length > 0 && (toCollect("ARS") > 0 || toCollect("USD") > 0) ? (
        <p className="mb-3 text-sm text-zinc-400">
          Por cobrar en estos proyectos: <Amount value={toCollect("ARS")} className="text-amber-300" />
          {toCollect("USD") > 0 ? (
            <>
              {" "}· <Amount value={toCollect("USD")} currency="USD" className="text-amber-300" />
            </>
          ) : null}
        </p>
      ) : null}

      {projects.length === 0 ? (
        <Card>
          <EmptyState action={<ButtonLink href="/proyectos/nuevo">Crear proyecto</ButtonLink>}>
            {sp.q ? "No hay proyectos que coincidan." : "No hay proyectos en esta lista."}
          </EmptyState>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {projects.map((p) => {
            const budget = p.approved_budget === null ? null : toNumber(p.approved_budget);
            const invoicedPct = budget ? Math.min(100, (toNumber(p.invoiced) / budget) * 100) : 0;
            const collectedPct = budget ? Math.min(100, (toNumber(p.collected) / budget) * 100) : 0;
            return (
              <Link key={p.id} href={`/proyectos/${p.id}`}>
                <Card className="h-full p-4 hover:border-zinc-700 active:bg-zinc-800/60">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-base text-zinc-100">{p.name}</p>
                      <p className="truncate text-xs text-zinc-500">
                        {p.client_name}
                        {p.service_type ? ` · ${p.service_type}` : ""}
                        {p.end_date ? ` · hasta ${date(p.end_date)}` : ""}
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${PROJECT_STATUS_STYLE[p.status]}`}>
                      {PROJECT_STATUS_LABEL[p.status]}
                    </span>
                  </div>
                  {budget !== null ? (
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-800" aria-hidden>
                      <div className="relative h-full">
                        <div className="absolute inset-y-0 left-0 bg-zinc-500" style={{ width: `${invoicedPct}%` }} />
                        <div className="absolute inset-y-0 left-0 bg-emerald-500" style={{ width: `${collectedPct}%` }} />
                      </div>
                    </div>
                  ) : null}
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <dt className="text-zinc-500">Presupuesto</dt>
                      <dd className="mt-0.5 text-zinc-200">
                        {budget === null ? <span className="text-zinc-500">Sin aprobar</span> : <Amount value={budget} currency={p.currency} />}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-500">Cobrado</dt>
                      <dd className="mt-0.5 text-emerald-300">
                        <Amount value={p.collected} currency={p.currency} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-500">Por cobrar</dt>
                      <dd className={`mt-0.5 ${toNumber(p.to_collect) > 0 ? "text-amber-300" : "text-zinc-400"}`}>
                        <Amount value={p.to_collect} currency={p.currency} />
                      </dd>
                    </div>
                  </dl>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
