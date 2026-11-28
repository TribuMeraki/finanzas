import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { ConfirmForm } from "@/components/confirm";
import { ObligationBadge } from "@/components/obligation-list";
import { Amount, Card, CardTitle, EmptyState, inputClass, Label, Notice, PageHeader } from "@/components/ui";
import { CRITERION_LABEL, getShootConfig, monthLabel } from "@/lib/commitments";
import { getMasterData, getPermissions, getProjectMasterData, getSession, getStartDate } from "@/lib/data";
import { date, todayAR, toNumber } from "@/lib/format";
import type { ShootDayView } from "@/lib/types";
import { confirmShoot, registerShoot, voidShoot } from "../compromisos/actions";

export const metadata: Metadata = { title: "Rodajes" };

export default async function ShootsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const { supabase, member } = await getSession();
  const [{ partners }, { projects }, perms, startDate, cfg, res] = await Promise.all([
    getMasterData(),
    getProjectMasterData(),
    getPermissions(),
    getStartDate(),
    getShootConfig(),
    supabase.from("v_shoot_days").select("*").order("shoot_date", { ascending: false }).limit(200),
  ]);
  const shoots = (res.data ?? []) as ShootDayView[];
  const beneficiary = partners.find((p) => p.id === cfg.beneficiario)?.name ?? "—";
  const configured = cfg.importe !== null && Number(cfg.importe) > 0 && !!cfg.beneficiario;
  const canConfirm = (s: ShootDayView) => perms.can("configurar_adicional") || (!!member?.partner_id && member.partner_id !== s.partner_id);

  // Totales por mes (jornadas confirmadas)
  const months = new Map<string, { count: number; days: number; total: number; paid: number; pending: number; currency: string }>();
  for (const s of shoots) {
    if (s.status !== "confirmada") continue;
    const k = `${s.shoot_date.slice(0, 7)}|${s.currency}`;
    const m = months.get(k) ?? { count: 0, days: 0, total: 0, paid: 0, pending: 0, currency: s.currency };
    m.count += 1;
    m.days += s.days;
    m.total += toNumber(s.extra_amount);
    m.paid += toNumber(s.paid);
    m.pending += toNumber(s.pending);
    months.set(k, m);
  }

  return (
    <>
      <PageHeader title="Rodajes" subtitle={`Adicional fijo por rodaje para ${beneficiary}`} />
      {sp.error ? <div className="mb-4"><Notice tone="error">{sp.error}</Notice></div> : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wider text-zinc-400">Importe vigente por {cfg.criterio === "por_rodaje" ? "rodaje" : "jornada"}</p>
          {configured ? (
            <Amount value={cfg.importe} currency={cfg.moneda} className="mt-1 block text-2xl font-semibold text-zinc-50" />
          ) : (
            <p className="mt-1 text-lg text-amber-300">Sin configurar</p>
          )}
          <p className="mt-2 text-sm text-zinc-400">
            Rodajes de varios días: {cfg.criterio ? CRITERION_LABEL[cfg.criterio].toLowerCase() : <span className="text-amber-300">criterio sin definir (cargá cada día por separado)</span>}.
          </p>
          <p className="mt-2 text-xs text-zinc-500">
            Se configura en <Link href="/configuracion" className="text-emerald-400">Configuración</Link>. Cambiarlo no modifica las jornadas ya cargadas.
          </p>
        </Card>

        <Card className="p-4">
          <p className="mb-3 text-sm font-medium text-zinc-200">Registrar rodaje</p>
          {!configured ? (
            <p className="text-sm text-zinc-400">Primero hay que configurar el importe del adicional (lo hace un administrador).</p>
          ) : (
            <ActionForm action={registerShoot} submitLabel="Registrar rodaje" confirmMessage="¿Registrar el rodaje?" resetOnSuccess>
              <div>
                <Label htmlFor="sh_project">Proyecto</Label>
                <select id="sh_project" name="project_id" required className={inputClass}>
                  <option value="">Elegí el proyecto</option>
                  {projects.filter((p) => p.status !== "cancelado" && p.status !== "finalizado").map((p) => (
                    <option key={p.id} value={p.id}>#{p.number} {p.name}</option>
                  ))}
                  {projects.filter((p) => p.status === "finalizado").map((p) => (
                    <option key={p.id} value={p.id}>#{p.number} {p.name} (finalizado)</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="sh_start">Fecha</Label>
                  <input id="sh_start" name="start" type="date" required defaultValue={todayAR()} className={inputClass} />
                </div>
                <div>
                  <Label htmlFor="sh_end">Hasta (si fueron varios días)</Label>
                  <input id="sh_end" name="end" type="date" className={inputClass} />
                </div>
              </div>
              <div>
                <Label htmlFor="sh_notes">Nota (opcional)</Label>
                <input id="sh_notes" name="notes" maxLength={300} className={inputClass} />
              </div>
              <p className="text-xs text-zinc-500">
                Genera el adicional de {beneficiary} como compromiso. Si lo carga {beneficiary}, otro socio o un administrador confirma la participación.
              </p>
            </ActionForm>
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <CardTitle>Total por mes</CardTitle>
        {months.size === 0 ? (
          <EmptyState>Todavía no hay rodajes confirmados.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-800/80">
            {[...months.entries()].map(([k, m]) => (
              <li key={k} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="capitalize text-zinc-200">
                  {monthLabel(`${k.slice(0, 7)}-01`)}
                  <span className="ml-1 text-xs normal-case text-zinc-500">{m.count} adicional(es) · {m.days} día(s)</span>
                </span>
                <span className="text-right">
                  <Amount value={m.total} currency={m.currency} className="block text-zinc-100" />
                  {m.pending > 0 ? (
                    <span className="text-xs text-amber-300">pendiente <Amount value={m.pending} currency={m.currency} /></span>
                  ) : (
                    <span className="text-xs text-emerald-300">pagado</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mt-4">
        <CardTitle>Jornadas</CardTitle>
        {shoots.length === 0 ? (
          <EmptyState>No hay rodajes registrados.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-800/80">
            {shoots.map((s) => (
              <li key={s.id} className="px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`truncate text-sm ${s.status === "anulada" ? "text-zinc-500 line-through" : "text-zinc-100"}`}>
                      {date(s.shoot_date)}
                      {s.end_date ? ` al ${date(s.end_date)}` : ""} · {s.project_name}
                    </p>
                    <p className="truncate text-xs text-zinc-500">
                      {s.partner_name} · {s.status === "pendiente" ? "falta confirmar la participación" : s.status === "anulada" ? `anulada: ${s.void_reason}` : "confirmada"}
                      {s.notes ? ` · ${s.notes}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Amount value={s.rate} currency={s.currency} className="text-sm" />
                    {s.obligation_state ? (
                      <Link href={`/compromisos/${s.obligation_id}`}><ObligationBadge state={s.obligation_state} /></Link>
                    ) : null}
                  </div>
                </div>
                {s.status !== "anulada" ? (
                  <div className="mt-2 flex flex-wrap items-start gap-2">
                    {s.status === "pendiente" && canConfirm(s) ? (
                      <ConfirmForm action={confirmShoot} title="¿Confirmar la participación y generar el adicional?">
                        <input type="hidden" name="id" value={s.id} />
                        <button className="h-9 rounded-xl bg-emerald-500 px-3 text-xs font-semibold text-zinc-950">Confirmar participación</button>
                      </ConfirmForm>
                    ) : null}
                    {s.obligation_id && toNumber(s.pending) > 0 ? (
                      <Link href={`/compromisos/${s.obligation_id}`} className="flex h-9 items-center rounded-xl border border-zinc-700 px-3 text-xs text-zinc-200">
                        Registrar pago
                      </Link>
                    ) : null}
                    {toNumber(s.paid) === 0 ? (
                      <details className="text-xs">
                        <summary className="flex h-9 cursor-pointer items-center rounded-xl border border-zinc-800 px-3 text-zinc-400">Anular</summary>
                        <div className="mt-2 w-72">
                          <ActionForm action={voidShoot} submitLabel="Anular jornada" confirmMessage="¿Anular esta jornada?">
                            <input type="hidden" name="id" value={s.id} />
                            <input name="reason" required minLength={3} placeholder="Motivo" aria-label="Motivo" className={inputClass} />
                          </ActionForm>
                        </div>
                      </details>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="mt-3 text-xs text-zinc-500">Inicio del registro: {date(startDate)}.</p>
    </>
  );
}
