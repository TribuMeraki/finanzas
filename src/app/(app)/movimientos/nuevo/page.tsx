import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getMasterData, getProjectMasterData, getSession, getStartDate } from "@/lib/data";
import { todayAR } from "@/lib/format";
import { SHORTCUTS } from "@/lib/operations";
import { OperationForm } from "./operation-form";

export const metadata: Metadata = { title: "Registrar movimiento" };

export default async function NewMovementPage({ searchParams }: { searchParams: Promise<{ tipo?: string; proyecto?: string }> }) {
  const { tipo, proyecto } = await searchParams;
  const shortcut = SHORTCUTS.find((s) => s.slug === tipo);
  if (shortcut?.href) redirect(shortcut.href);
  const { member } = await getSession();

  if (!shortcut) {
    return (
      <>
        <PageHeader title="Registrar movimiento" subtitle="¿Qué pasó?" />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {SHORTCUTS.map((s) => (
            <Link key={s.slug} href={s.href ?? `/movimientos/nuevo?tipo=${s.slug}`}>
              <Card className="h-full p-4 hover:border-zinc-700 active:bg-zinc-800/60">
                <p className="text-base text-zinc-100">{s.title}</p>
                <p className="mt-0.5 text-xs text-zinc-500">{s.hint}</p>
              </Card>
            </Link>
          ))}
        </div>
      </>
    );
  }

  const { supabase } = await getSession();
  const [{ accounts, partners, categories }, { projects, vendors }, startDate, rateRes] = await Promise.all([
    getMasterData(),
    getProjectMasterData(),
    getStartDate(),
    supabase.from("v_last_exchange_rate").select("exchange_rate").maybeSingle(),
  ]);

  return (
    <>
      <PageHeader
        title={shortcut.title}
        subtitle={
          <Link href="/movimientos/nuevo" className="hover:text-zinc-100">
            ‹ Cambiar tipo
          </Link>
        }
      />
      <Card className="p-4 md:p-6">
        {accounts.length === 0 ? (
          <p className="text-sm text-zinc-400">
            Primero hay que crear las cuentas de los socios en <Link href="/configuracion" className="text-emerald-400">Configuración</Link>.
          </p>
        ) : (
          <OperationForm
            shortcut={shortcut}
            accounts={accounts}
            partners={partners}
            categories={categories}
            today={todayAR()}
            minDate={startDate}
            defaultPartnerId={member?.partner_id ?? null}
            lastRate={(rateRes.data?.exchange_rate as string | undefined) ?? null}
            projects={projects.filter((p) => p.status !== "cancelado" || p.id === proyecto)}
            defaultProjectId={projects.some((p) => p.id === proyecto) ? proyecto! : null}
            vendors={vendors.filter((v) => v.active).map((v) => v.name)}
          />
        )}
      </Card>
    </>
  );
}
