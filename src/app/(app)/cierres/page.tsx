import type { Metadata } from "next";
import Link from "next/link";
import { ConfirmForm } from "@/components/confirm";
import { Amount, Card, CardTitle, Notice, PageHeader } from "@/components/ui";
import { addMonths, monthLabel } from "@/lib/commitments";
import { getPermissions, getSession, getStartDate } from "@/lib/data";
import { dateTime, todayAR } from "@/lib/format";
import { CLOSING_STATUS_LABEL, CLOSING_STEPS, monthRange, type Closing } from "@/lib/reports";
import { startClosing } from "./actions";

export const metadata: Metadata = { title: "Cierres" };

const STATUS_STYLE: Record<string, string> = {
  sin_iniciar: "bg-zinc-800 text-zinc-300",
  en_curso: "bg-amber-500/15 text-amber-300",
  cerrado: "bg-emerald-500/10 text-emerald-300",
  reabierto: "bg-zinc-800 text-zinc-500",
};

export default async function ClosingsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await getSession();
  const [perms, startDate, res] = await Promise.all([
    getPermissions(),
    getStartDate(),
    supabase.from("v_closings").select("*").order("period", { ascending: false }).order("started_at", { ascending: false }),
  ]);
  const closings = (res.data ?? []) as Closing[];
  const canClose = perms.can("cerrar_periodos");
  const today = todayAR();
  const lastDone = addMonths(today.slice(0, 7), -1);
  const first = startDate.slice(0, 7);
  const months = first <= lastDone ? monthRange(first, lastDone).reverse() : [];
  const current = (ym: string) => closings.find((c) => c.period.startsWith(ym) && c.status !== "reabierto") ?? null;
  const history = closings.filter((c) => c.status === "reabierto");
  // El próximo mes a cerrar: el más antiguo sin cierre vigente cerrado.
  const nextToClose = [...months].reverse().find((m) => current(m)?.status !== "cerrado") ?? null;
  const pendingAdj = closings.reduce((s, c) => s + (c.status === "cerrado" ? c.adjustments_pending : 0), 0);

  return (
    <>
      <PageHeader
        title="Cierres mensuales"
        subtitle="Revisión guiada de cada mes: congela el informe y traslada los saldos al mes siguiente"
      />
      {sp.error ? <div className="mb-4"><Notice tone="error">{sp.error}</Notice></div> : null}
      {pendingAdj > 0 ? (
        <div className="mb-4">
          <Notice tone="warn">
            Hay {pendingAdj} operación(es) cargadas después de un cierre con fecha de un mes cerrado. Revisalas en el mes correspondiente.
          </Notice>
        </div>
      ) : null}
      {!canClose ? (
        <div className="mb-4">
          <Notice>Los cierres los hace un administrador. Vos podés ver los informes y conciliar tus cuentas.</Notice>
        </div>
      ) : null}

      <Card>
        <CardTitle>Meses</CardTitle>
        {months.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-zinc-400">
            El registro empieza en {monthLabel(`${first}-01`)}. El primer cierre se puede hacer cuando termine ese mes.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-800/80">
            {months.map((m) => {
              const c = current(m);
              const status = c?.status ?? "sin_iniciar";
              const done = c ? CLOSING_STEPS.filter((s) => c.steps?.[s.key]).length : 0;
              const ars = c?.cash?.find((x) => x.currency === "ARS");
              return (
                <li key={m} className="flex items-center gap-3 px-4 py-3">
                  <Link href={`/cierres/${m}`} className="min-w-0 flex-1">
                    <p className="text-sm capitalize text-zinc-100">{monthLabel(`${m}-01`)}</p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {status === "cerrado" && c ? (
                        <>
                          Cerrado {dateTime(c.closed_at)}
                          {ars ? <> · caja final <Amount value={ars.closing} /></> : null}
                          {c.adjustments_pending > 0 ? <span className="text-amber-300"> · {c.adjustments_pending} ajuste(s) sin revisar</span> : null}
                        </>
                      ) : status === "en_curso" ? (
                        `${done} de ${CLOSING_STEPS.length} pasos revisados`
                      ) : (
                        "Ver informe preliminar"
                      )}
                    </p>
                  </Link>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[status]}`}>
                    {CLOSING_STATUS_LABEL[status]}
                  </span>
                  {canClose && !c && m === nextToClose ? (
                    <ConfirmForm action={startClosing} title={`¿Iniciar el cierre de ${monthLabel(`${m}-01`)}?`}>
                      <input type="hidden" name="month" value={m} />
                      <button className="h-9 rounded-xl bg-emerald-500 px-3 text-sm font-semibold text-zinc-950">Iniciar</button>
                    </ConfirmForm>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <p className="px-4 py-3 text-xs text-zinc-500">
          El mes en curso ({monthLabel(`${today.slice(0, 7)}-01`)}) se cierra cuando termina. Ver el{" "}
          <Link href={`/cierres/${today.slice(0, 7)}`} className="text-emerald-400">informe preliminar</Link>.
        </p>
      </Card>

      {history.length > 0 ? (
        <Card className="mt-4">
          <CardTitle>Cierres reabiertos (historial)</CardTitle>
          <ul className="divide-y divide-zinc-800/80 text-sm">
            {history.map((c) => (
              <li key={c.id} className="px-4 py-3">
                <p className="capitalize text-zinc-300">{monthLabel(c.period)}</p>
                <p className="text-xs text-zinc-500">
                  {c.closed_at ? `Cerrado ${dateTime(c.closed_at)} · ` : ""}reabierto {dateTime(c.reopened_at)}: {c.reopen_reason}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
