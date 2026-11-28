import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Amount, ButtonLink, Card, EmptyState, inputClass, Label, Notice, PageHeader } from "@/components/ui";
import { getMasterData, getPermissions, getSession, getStartDate } from "@/lib/data";
import { date } from "@/lib/format";
import type { Operation } from "@/lib/types";
import { saveOpening } from "../actions";

export const metadata: Metadata = { title: "Apertura" };

function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export default async function OpeningPage() {
  const { supabase } = await getSession();
  const [{ accounts, partners }, perms, startDate, openingsRes] = await Promise.all([
    getMasterData(),
    getPermissions(),
    getStartDate(),
    supabase.from("operations").select("*").eq("kind", "apertura").neq("status", "anulado"),
  ]);
  const openings = (openingsRes.data ?? []) as Operation[];
  const byAccount = new Map(openings.map((o) => [o.to_account_id, o]));
  const partnerName = new Map(partners.map((p) => [p.id, p.name]));
  const pending = accounts.filter((a) => a.active && !byAccount.has(a.id));
  const canOpen = perms.can("registrar_apertura");

  return (
    <>
      <PageHeader title="Apertura de saldos" subtitle={`El registro empieza el ${date(startDate)}`} />

      <div className="mb-4">
        <Notice>
          Cargá cuánto dinero de Meraki había en cada cuenta al cierre del día anterior al inicio, conciliado con el
          extracto bancario. Cada saldo inicial queda como un movimiento confirmado; si te equivocás, se anula y se carga de
          nuevo.
        </Notice>
      </div>

      {accounts.length === 0 ? (
        <Card>
          <EmptyState action={<ButtonLink href="/configuracion">Crear cuentas</ButtonLink>}>
            Primero creá las cuentas bancarias de cada socio.
          </EmptyState>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card className="p-4">
            <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">Saldos cargados</h2>
            {openings.length === 0 ? (
              <p className="text-sm text-zinc-500">Todavía no se cargó ningún saldo inicial.</p>
            ) : (
              <ul className="divide-y divide-zinc-800/80">
                {accounts
                  .filter((a) => byAccount.has(a.id))
                  .map((a) => {
                    const o = byAccount.get(a.id)!;
                    return (
                      <li key={a.id}>
                        <Link href={`/movimientos/${o.id}`} className="flex justify-between py-2.5 text-sm">
                          <span className="text-zinc-300">
                            {a.name} <span className="text-zinc-500">({a.partner_id ? partnerName.get(a.partner_id) : "Meraki"})</span>
                          </span>
                          <Amount value={o.amount} currency={o.currency} className="text-zinc-100" />
                        </Link>
                      </li>
                    );
                  })}
              </ul>
            )}
          </Card>

          <Card className="p-4">
            <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">Cargar saldos iniciales</h2>
            {!canOpen ? (
              <p className="text-sm text-zinc-500">Sólo un administrador puede cargar saldos iniciales.</p>
            ) : pending.length === 0 ? (
              <p className="text-sm text-zinc-500">Todas las cuentas activas ya tienen saldo inicial.</p>
            ) : (
              <ActionForm action={saveOpening} submitLabel="Guardar saldos iniciales" confirmMessage="¿Confirmás los saldos iniciales? Quedan registrados como movimientos confirmados.">
                <div>
                  <Label htmlFor="effective_date">Fecha del saldo</Label>
                  <input id="effective_date" name="effective_date" type="date" required defaultValue={dayBefore(startDate)} className={inputClass} />
                </div>
                {pending.map((a) => (
                  <div key={a.id}>
                    <Label htmlFor={`amount-${a.id}`}>
                      {a.name} <span className="text-zinc-500">· {a.currency} ({a.partner_id ? partnerName.get(a.partner_id) : "Meraki"})</span>
                    </Label>
                    <input id={`amount-${a.id}`} name={`amount:${a.id}`} inputMode="decimal" placeholder="0,00" className={`${inputClass} tabular-nums`} />
                  </div>
                ))}
              </ActionForm>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
