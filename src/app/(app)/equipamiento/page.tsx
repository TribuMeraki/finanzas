import type { Metadata } from "next";
import { ActionForm } from "@/components/action-form";
import { ObligationList } from "@/components/obligation-list";
import { Amount, Card, EmptyState, inputClass, Label, PageHeader } from "@/components/ui";
import { getMasterData, getProjectMasterData, getSession } from "@/lib/data";
import { date, todayAR, toNumber } from "@/lib/format";
import type { EquipmentView, ObligationView } from "@/lib/types";
import { createEquipment } from "../compromisos/actions";

export const metadata: Metadata = { title: "Equipamiento y cuotas" };

export default async function EquipmentPage() {
  const { supabase } = await getSession();
  const [{ accounts, partners, categories }, { vendors }, eqRes, obRes] = await Promise.all([
    getMasterData(),
    getProjectMasterData(),
    supabase.from("v_equipment").select("*").order("purchase_date", { ascending: false }),
    supabase.from("v_obligations").select("*").eq("kind", "cuota").order("installment_no"),
  ]);
  const items = (eqRes.data ?? []) as EquipmentView[];
  const cuotas = (obRes.data ?? []) as ObligationView[];
  const gastos = categories.filter((c) => c.active && c.kind === "gasto");
  const defCat = gastos.find((c) => c.name === "Cuotas")?.id;

  return (
    <>
      <PageHeader title="Equipamiento y cuotas" subtitle="Cada cuota futura es un compromiso; recién es egreso cuando se paga" />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          {items.length === 0 ? (
            <Card>
              <EmptyState>Todavía no hay equipos cargados.</EmptyState>
            </Card>
          ) : (
            items.map((e) => (
              <Card key={e.id}>
                <div className="flex items-start justify-between gap-3 px-4 pt-4">
                  <div className="min-w-0">
                    <p className="truncate text-base font-medium text-zinc-50">{e.name}</p>
                    <p className="truncate text-xs text-zinc-500">
                      Compra {date(e.purchase_date)}
                      {e.partner_name ? ` · ${e.partner_name}` : ""}
                      {e.vendor_name ? ` · ${e.vendor_name}` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 text-right text-sm">
                    <span className="block text-xs text-zinc-500">precio</span>
                    <Amount value={e.total_amount} currency={e.currency} />
                  </span>
                </div>
                <dl className="mx-4 mt-3 grid grid-cols-3 gap-2 rounded-xl bg-zinc-950 p-3 text-center text-xs">
                  <div>
                    <dt className="text-zinc-500">Cuotas pagas</dt>
                    <dd className="text-zinc-100">{e.installments_paid}/{e.installments}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Pagado</dt>
                    <dd><Amount value={e.paid} currency={e.currency} /></dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Saldo</dt>
                    <dd><Amount value={e.pending} currency={e.currency} className={toNumber(e.pending) > 0 ? "text-amber-300" : ""} /></dd>
                  </div>
                </dl>
                {toNumber(e.installments_total) !== toNumber(e.total_amount) ? (
                  <p className="px-4 pt-2 text-xs text-zinc-500">
                    Total financiado: <Amount value={e.installments_total} currency={e.currency} /> (distinto del precio por intereses o anticipo).
                  </p>
                ) : null}
                <details className="mt-2 border-t border-zinc-800/80">
                  <summary className="cursor-pointer px-4 py-3 text-sm text-zinc-300">
                    Ver cuotas{e.next_due_date ? ` · próxima ${date(e.next_due_date)}` : ""}
                  </summary>
                  <ObligationList items={cuotas.filter((c) => c.equipment_id === e.id)} showKind={false} />
                </details>
              </Card>
            ))
          )}
        </div>

        <Card className="p-4">
          <p className="mb-3 text-sm font-medium text-zinc-200">Nueva compra</p>
          <ActionForm action={createEquipment} submitLabel="Registrar compra" confirmMessage="¿Registrar la compra y sus cuotas?" resetOnSuccess>
            <div>
              <Label htmlFor="eq_name">Equipo</Label>
              <input id="eq_name" name="name" required placeholder="Ej.: Notebook de Maru" className={inputClass} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="eq_total">Precio total</Label>
                <input id="eq_total" name="total" required inputMode="decimal" className={inputClass} />
              </div>
              <div>
                <Label htmlFor="eq_cur">Moneda</Label>
                <select id="eq_cur" name="currency" className={inputClass}>
                  <option value="ARS">ARS</option>
                  <option value="USD">USD</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="eq_n">Cantidad de cuotas</Label>
                <input id="eq_n" name="installments" type="number" min={1} max={120} required defaultValue={1} className={inputClass} />
              </div>
              <div>
                <Label htmlFor="eq_amt">Importe de cada cuota</Label>
                <input id="eq_amt" name="installment_amount" inputMode="decimal" placeholder="Total ÷ cuotas" className={inputClass} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="eq_date">Fecha de compra</Label>
                <input id="eq_date" name="purchase_date" type="date" required defaultValue={todayAR()} className={inputClass} />
              </div>
              <div>
                <Label htmlFor="eq_first">Vence la 1ª cuota</Label>
                <input id="eq_first" name="first_due" type="date" required className={inputClass} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="eq_partner">Para (opcional)</Label>
                <select id="eq_partner" name="partner_id" className={inputClass}>
                  <option value="">Meraki</option>
                  {partners.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="eq_cat">Categoría de las cuotas</Label>
                <select id="eq_cat" name="category_id" defaultValue={defCat} className={inputClass}>
                  {gastos.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <Label htmlFor="eq_vendor">Proveedor (opcional)</Label>
              <input id="eq_vendor" name="vendor" list="eq_vendors" className={inputClass} />
              <datalist id="eq_vendors">
                {vendors.filter((v) => v.active).map((v) => (
                  <option key={v.id} value={v.name} />
                ))}
              </datalist>
            </div>
            <div>
              <Label htmlFor="eq_acc">Cuenta que paga las cuotas (opcional)</Label>
              <select id="eq_acc" name="default_account_id" className={inputClass}>
                <option value="">A definir al pagar</option>
                {accounts.filter((a) => a.active).map((a) => (
                  <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="eq_notes">Notas (opcional)</Label>
              <input id="eq_notes" name="notes" maxLength={500} className={inputClass} />
            </div>
            <p className="text-xs text-zinc-500">
              Si el importe de cuota incluye intereses, cargalo: el saldo de financiación se calcula con las cuotas. Con 1 cuota es
              una compra al contado. El tratamiento contable del activo se valida con el contador.
            </p>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
