import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { ConfirmForm } from "@/components/confirm";
import { ObligationList } from "@/components/obligation-list";
import { Amount, Card, CardTitle, EmptyState, inputClass, Label, Notice, PageHeader } from "@/components/ui";
import { FREQUENCY_LABEL, syncRecurring } from "@/lib/commitments";
import { getMasterData, getProjectMasterData, getSession } from "@/lib/data";
import { date, todayAR } from "@/lib/format";
import type { Frequency, ObligationView, RecurringExpense } from "@/lib/types";
import { saveRecurring, toggleRecurring } from "../compromisos/actions";

export const metadata: Metadata = { title: "Gastos recurrentes" };

const fmt2 = (v: string | null | undefined) => (v ? Number(v).toFixed(2).replace(".", ",") : "");

export default async function RecurringPage({ searchParams }: { searchParams: Promise<{ editar?: string; error?: string }> }) {
  const sp = await searchParams;
  await syncRecurring();
  const { supabase } = await getSession();
  const [{ accounts, partners, categories }, { vendors }, recRes, obRes] = await Promise.all([
    getMasterData(),
    getProjectMasterData(),
    supabase.from("recurring_expenses").select("*").order("active", { ascending: false }).order("name"),
    supabase.from("v_obligations").select("*").eq("kind", "gasto_recurrente").is("voided_at", null).neq("state", "pagado")
      .order("due_date", { ascending: true }),
  ]);
  const list = (recRes.data ?? []) as RecurringExpense[];
  const upcoming = (obRes.data ?? []) as ObligationView[];
  const editing = list.find((r) => r.id === sp.editar) ?? null;
  const gastos = categories.filter((c) => c.active && c.kind === "gasto");
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const partnerName = new Map(partners.map((p) => [p.id, p.name]));
  const vendorName = new Map(vendors.map((v) => [v.id, v.name]));
  const defCat = gastos.find((c) => c.name === "Gastos operativos")?.id;

  return (
    <>
      <PageHeader
        title="Gastos recurrentes"
        subtitle="Drive, plataformas de IA, software, monotributos… Cada vencimiento queda como compromiso"
      />
      {sp.error ? <div className="mb-4"><Notice tone="error">{sp.error}</Notice></div> : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>Configurados</CardTitle>
          {list.length === 0 ? (
            <EmptyState>Todavía no hay gastos recurrentes.</EmptyState>
          ) : (
            <ul className="divide-y divide-zinc-800/80">
              {list.map((r) => (
                <li key={r.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className={`truncate text-sm ${r.active ? "text-zinc-100" : "text-zinc-500"}`}>
                        {r.name} {!r.active ? "(inactivo)" : ""}
                      </p>
                      <p className="truncate text-xs text-zinc-500">
                        {FREQUENCY_LABEL[r.frequency]} desde {date(r.start_date)}
                        {r.end_date ? ` hasta ${date(r.end_date)}` : ""} · {catName.get(r.category_id)}
                        {r.partner_id ? ` · ${partnerName.get(r.partner_id)}` : ""}
                        {r.vendor_id ? ` · ${vendorName.get(r.vendor_id)}` : ""}
                      </p>
                    </div>
                    <span className="shrink-0 text-right text-sm">
                      <Amount value={r.amount} currency={r.currency} />
                      <span className="block text-xs text-zinc-500">{r.variable ? "estimado" : "fijo"}</span>
                    </span>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <Link href={`/recurrentes?editar=${r.id}`} className="flex h-9 items-center rounded-xl border border-zinc-800 px-3 text-xs text-zinc-300">
                      Editar
                    </Link>
                    <ConfirmForm action={toggleRecurring} title={r.active ? `¿Desactivar ${r.name}?` : `¿Reactivar ${r.name}?`}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="active" value={String(r.active)} />
                      <button className="h-9 rounded-xl border border-zinc-800 px-3 text-xs text-zinc-400 hover:text-zinc-100">
                        {r.active ? "Desactivar" : "Reactivar"}
                      </button>
                    </ConfirmForm>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4">
          <p className="mb-3 text-sm font-medium text-zinc-200">{editing ? `Editar ${editing.name}` : "Nuevo gasto recurrente"}</p>
          <ActionForm
            key={editing?.id ?? "nuevo"}
            action={saveRecurring}
            submitLabel={editing ? "Guardar cambios" : "Agregar"}
            confirmMessage={editing ? "¿Guardar los cambios?" : "¿Agregar el gasto recurrente?"}
            resetOnSuccess={!editing}
          >
            {editing ? <input type="hidden" name="id" value={editing.id} /> : null}
            <div>
              <Label htmlFor="re_name">Nombre</Label>
              <input id="re_name" name="name" required defaultValue={editing?.name} placeholder="Ej.: Google Drive, Monotributo Joni" className={inputClass} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="re_amount">Importe</Label>
                <input id="re_amount" name="amount" required inputMode="decimal" defaultValue={fmt2(editing?.amount)} className={inputClass} />
              </div>
              <div>
                <Label htmlFor="re_cur">Moneda</Label>
                <select id="re_cur" name="currency" defaultValue={editing?.currency ?? "ARS"} className={inputClass}>
                  <option value="ARS">ARS</option>
                  <option value="USD">USD</option>
                </select>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-zinc-300">
              <input type="checkbox" name="variable" defaultChecked={editing?.variable ?? false} className="h-4 w-4 accent-emerald-500" />
              El importe varía (se confirma al pagar)
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="re_freq">Frecuencia</Label>
                <select id="re_freq" name="frequency" defaultValue={editing?.frequency ?? "mensual"} className={inputClass}>
                  {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((f) => (
                    <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="re_start">Primer vencimiento</Label>
                <input id="re_start" name="start_date" type="date" required defaultValue={editing?.start_date ?? todayAR()} className={inputClass} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="re_cat">Categoría</Label>
                <select id="re_cat" name="category_id" required defaultValue={editing?.category_id ?? defCat} className={inputClass}>
                  {gastos.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="re_end">Hasta (opcional)</Label>
                <input id="re_end" name="end_date" type="date" defaultValue={editing?.end_date ?? ""} className={inputClass} />
              </div>
            </div>
            <div>
              <Label htmlFor="re_vendor">Proveedor o servicio (opcional)</Label>
              <input id="re_vendor" name="vendor" list="re_vendors" defaultValue={editing?.vendor_id ? vendorName.get(editing.vendor_id) : ""} className={inputClass} />
              <datalist id="re_vendors">
                {vendors.filter((v) => v.active).map((v) => (
                  <option key={v.id} value={v.name} />
                ))}
              </datalist>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="re_partner">Socio relacionado (opcional)</Label>
                <select id="re_partner" name="partner_id" defaultValue={editing?.partner_id ?? ""} className={inputClass}>
                  <option value="">Ninguno</option>
                  {partners.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="re_acc">Cuenta pagadora</Label>
                <select id="re_acc" name="default_account_id" defaultValue={editing?.default_account_id ?? ""} className={inputClass}>
                  <option value="">A definir</option>
                  {accounts.filter((a) => a.active).map((a) => (
                    <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>
                  ))}
                </select>
              </div>
            </div>
            {editing ? (
              <p className="text-xs text-zinc-500">
                Un cambio de importe o categoría se aplica a los vencimientos que todavía no tienen pagos. Para cambiar la frecuencia
                o el primer vencimiento, desactivalo y creá uno nuevo.{" "}
                <Link href="/recurrentes" className="text-emerald-400">Cancelar edición</Link>
              </p>
            ) : null}
          </ActionForm>
        </Card>
      </div>

      <Card className="mt-4">
        <CardTitle>Próximos vencimientos</CardTitle>
        {upcoming.length === 0 ? (
          <EmptyState>No hay vencimientos pendientes. Se generan hasta fin del mes que viene.</EmptyState>
        ) : (
          <ObligationList items={upcoming} showKind={false} />
        )}
      </Card>
    </>
  );
}
