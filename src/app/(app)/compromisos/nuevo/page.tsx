import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Card, inputClass, Label, PageHeader } from "@/components/ui";
import { getMasterData, getProjectMasterData } from "@/lib/data";
import { createVendorObligation } from "../actions";

export const metadata: Metadata = { title: "Nuevo vencimiento" };

export default async function NewObligationPage({ searchParams }: { searchParams: Promise<{ proyecto?: string }> }) {
  const { proyecto } = await searchParams;
  const [{ accounts, partners, categories }, { projects, vendors }] = await Promise.all([getMasterData(), getProjectMasterData()]);
  const partnerName = new Map(partners.map((p) => [p.id, p.name]));
  const gastos = categories.filter((c) => c.active && c.kind === "gasto");
  const defCat = gastos.find((c) => c.name === "Costos de producción")?.id;

  return (
    <>
      <PageHeader
        title="Nuevo vencimiento"
        subtitle={<Link href="/compromisos" className="hover:text-zinc-100">‹ Compromisos</Link>}
      />
      <Card className="p-4 md:p-6">
        <p className="mb-4 text-sm text-zinc-400">
          Algo que Meraki tiene que pagarle a un proveedor en una fecha. Queda como compromiso (resta del disponible) y se
          convierte en egreso recién cuando se registra el pago. Para cuotas usá{" "}
          <Link href="/equipamiento" className="text-emerald-400">Equipamiento</Link> y para servicios mensuales{" "}
          <Link href="/recurrentes" className="text-emerald-400">Gastos recurrentes</Link>.
        </p>
        <ActionForm action={createVendorObligation} submitLabel="Registrar vencimiento" confirmMessage="¿Registrar el vencimiento?">
          <div>
            <Label htmlFor="nv_vendor">Proveedor</Label>
            <input id="nv_vendor" name="vendor" required list="vendors" autoComplete="off" className={inputClass} />
            <datalist id="vendors">
              {vendors.filter((v) => v.active).map((v) => (
                <option key={v.id} value={v.name} />
              ))}
            </datalist>
          </div>
          <div>
            <Label htmlFor="nv_desc">Concepto</Label>
            <input id="nv_desc" name="description" required minLength={3} maxLength={300} placeholder="Ej.: Alquiler de luces" className={inputClass} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="nv_amount">Importe</Label>
              <input id="nv_amount" name="amount" required inputMode="decimal" autoComplete="off" className={`${inputClass} tabular-nums`} />
            </div>
            <div>
              <Label htmlFor="nv_cur">Moneda</Label>
              <select id="nv_cur" name="currency" className={inputClass}>
                <option value="ARS">Pesos (ARS)</option>
                <option value="USD">Dólares (USD)</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="nv_due">Vence</Label>
              <input id="nv_due" name="due_date" type="date" className={inputClass} />
            </div>
            <div>
              <Label htmlFor="nv_cat">Categoría</Label>
              <select id="nv_cat" name="category_id" defaultValue={defCat} className={inputClass}>
                {gastos.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <Label htmlFor="nv_project">Proyecto (opcional)</Label>
            <select id="nv_project" name="project_id" defaultValue={projects.some((p) => p.id === proyecto) ? proyecto : ""} className={inputClass}>
              <option value="">Sin proyecto</option>
              {projects.filter((p) => p.status !== "cancelado").map((p) => (
                <option key={p.id} value={p.id}>#{p.number} {p.name}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-zinc-500">Si es de un proyecto, al pagarlo se suma a sus costos.</p>
          </div>
          <div>
            <Label htmlFor="nv_acc">Cuenta que suele pagarlo (opcional)</Label>
            <select id="nv_acc" name="default_account_id" className={inputClass}>
              <option value="">A definir al pagar</option>
              {accounts.filter((a) => a.active).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.currency}{a.partner_id ? ` (${partnerName.get(a.partner_id)})` : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="nv_notes">Notas (opcional)</Label>
            <input id="nv_notes" name="notes" maxLength={500} className={inputClass} />
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
