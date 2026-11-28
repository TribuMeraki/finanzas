import type { Metadata } from "next";
import { ActionForm } from "@/components/action-form";
import { ConfirmForm } from "@/components/confirm";
import { Card, CardTitle, inputClass, Label, Notice, PageHeader } from "@/components/ui";
import { CRITERION_LABEL, getShootConfig } from "@/lib/commitments";
import { getMasterData, getPermissions, getSession, getStartDate } from "@/lib/data";
import { rate } from "@/lib/format";
import type { Member } from "@/lib/types";
import {
  createAccount,
  createCategory,
  createPartner,
  invite,
  toggleAccount,
  updateAccountFee,
  updateMember,
  updatePermissions,
  updateStartDate,
} from "../actions";
import { saveShootConfig } from "../compromisos/actions";

export const metadata: Metadata = { title: "Configuración" };

const PERMISSION_LABELS: [string, string][] = [
  ["registrar_apertura", "Cargar saldos iniciales"],
  ["anular_confirmados", "Anular movimientos confirmados (con reversión)"],
  ["ajustar_conciliacion", "Registrar ajustes de conciliación"],
  ["ver_auditoria", "Ver el historial de auditoría"],
  ["gestionar_sueldos", "Cargar y corregir sueldos acordados"],
  ["configurar_adicional", "Configurar el adicional por rodaje y confirmar jornadas"],
  ["cerrar_periodos", "Cerrar y reabrir meses, revisar ajustes posteriores"],
];

const smallSelect = "h-10 rounded-xl border border-zinc-800 bg-zinc-950 px-2 text-sm text-zinc-200";

export default async function SettingsPage() {
  const { supabase, user } = await getSession();
  const [{ partners, accounts, categories }, perms, startDate, shootCfg] = await Promise.all([
    getMasterData(),
    getPermissions(),
    getStartDate(),
    getShootConfig(),
  ]);
  const canShoot = perms.can("configurar_adicional");
  const isAdmin = perms.isAdmin;

  const [membersRes, invitesRes] = await Promise.all([
    supabase.from("members").select("*").order("email"),
    isAdmin ? supabase.from("invitations").select("*").is("accepted_at", null).order("created_at") : Promise.resolve({ data: [] }),
  ]);
  const members = (membersRes.data ?? []) as Member[];
  const invites = (invitesRes.data ?? []) as { email: string; role: string; partner_id: string | null }[];
  const partnerName = new Map(partners.map((p) => [p.id, p.name]));

  return (
    <>
      <PageHeader title="Configuración" subtitle={isAdmin ? "Sos administrador" : "Sólo lectura: los cambios los hace un administrador"} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <CardTitle>Cuentas</CardTitle>
          <p className="px-4 pb-3 text-sm text-zinc-400">
            Cada cuenta tiene una sola moneda. Una app con caja en pesos y en dólares (por ejemplo Fiwind) se carga como dos cuentas.
            La comisión (%) sólo sugiere un valor al transferir o cambiar; la comisión real se confirma en cada operación.
          </p>
          <ul className="divide-y divide-zinc-800/80 border-t border-zinc-800/80">
            {accounts.map((a) => (
              <li key={a.id} className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <p className={`text-sm ${a.active ? "text-zinc-100" : "text-zinc-500"}`}>
                    {a.name} <span className="text-xs text-zinc-500">{a.currency}</span> {!a.active ? "(inactiva)" : ""}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {a.partner_id ? partnerName.get(a.partner_id) : "Meraki (sin socio)"}
                    {a.bank ? ` · ${a.bank}` : ""} · comisión {a.fee_pct != null ? `${rate(a.fee_pct)}%` : "sin configurar"}
                  </p>
                </div>
                {isAdmin ? (
                  <div className="flex items-start gap-2">
                    <ActionForm action={updateAccountFee} submitLabel="Guardar %" className="flex items-start gap-2">
                      <input type="hidden" name="id" value={a.id} />
                      <input
                        name="fee_pct"
                        inputMode="decimal"
                        defaultValue={a.fee_pct != null ? String(Number(a.fee_pct)).replace(".", ",") : ""}
                        placeholder="% comisión"
                        className="h-10 w-28 rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-sm"
                      />
                    </ActionForm>
                    <ConfirmForm action={toggleAccount} title={a.active ? `¿Desactivar ${a.name}?` : `¿Activar ${a.name}?`}>
                      <input type="hidden" name="id" value={a.id} />
                      <input type="hidden" name="active" value={String(a.active)} />
                      <button className="h-10 rounded-xl border border-zinc-800 px-3 text-xs text-zinc-400 hover:text-zinc-100">
                        {a.active ? "Desactivar" : "Activar"}
                      </button>
                    </ConfirmForm>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {isAdmin ? (
            <div className="border-t border-zinc-800/80 p-4">
              <p className="mb-3 text-sm font-medium text-zinc-200">Nueva cuenta</p>
              <ActionForm action={createAccount} submitLabel="Crear cuenta" resetOnSuccess className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <Label htmlFor="acc-name">Nombre</Label>
                  <input id="acc-name" name="name" required placeholder="Ej.: Fiwind USD" className={inputClass} />
                </div>
                <div>
                  <Label htmlFor="acc-partner">Titular / custodio</Label>
                  <select id="acc-partner" name="partner_id" className={inputClass}>
                    <option value="">Meraki (sin socio)</option>
                    {partners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="acc-currency">Moneda</Label>
                  <select id="acc-currency" name="currency" className={inputClass}>
                    <option value="ARS">Pesos (ARS)</option>
                    <option value="USD">Dólares (USD)</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="acc-bank">Banco o app</Label>
                  <input id="acc-bank" name="bank" placeholder="Ej.: Galicia, Wise, Fiwind" className={inputClass} />
                </div>
                <div>
                  <Label htmlFor="acc-fee">Comisión al extraer/convertir (%)</Label>
                  <input id="acc-fee" name="fee_pct" inputMode="decimal" placeholder="Opcional" className={inputClass} />
                </div>
              </ActionForm>
            </div>
          ) : null}
        </Card>

        <Card id="usuarios" className="scroll-mt-4">
          <CardTitle>Usuarios</CardTitle>
          <p className="px-4 pb-2 text-xs text-zinc-500">
            Vinculá cada usuario con su socio: define sus cuentas, el emisor de sus facturas y a nombre de quién carga.
          </p>
          <ul className="divide-y divide-zinc-800/80">
            {members.map((m) => (
              <li key={m.user_id} className="px-4 py-3">
                <p className="truncate text-sm text-zinc-100">
                  {m.email} {m.user_id === user.id ? <span className="text-xs text-zinc-500">(vos)</span> : null}
                </p>
                {isAdmin ? (
                  <ConfirmForm action={updateMember} title={`¿Cambiar el acceso de ${m.email}?`} className="mt-2 flex flex-wrap items-center gap-2">
                    <input type="hidden" name="user_id" value={m.user_id} />
                    <select name="partner_id" defaultValue={m.partner_id ?? ""} className={smallSelect}>
                      <option value="">Sin socio</option>
                      {partners.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select name="role" defaultValue={m.role} className={smallSelect}>
                      <option value="socio">Socio</option>
                      <option value="admin">Administrador</option>
                    </select>
                    <label className="flex items-center gap-1 text-xs text-zinc-400">
                      <input type="checkbox" name="active" defaultChecked={m.active} className="accent-emerald-500" /> Activo
                    </label>
                    <button className="h-10 rounded-xl bg-zinc-800 px-3 text-xs text-zinc-100">Guardar</button>
                  </ConfirmForm>
                ) : (
                  <p className="text-xs text-zinc-500">
                    {m.role === "admin" ? "Administrador" : "Socio"}
                    {m.partner_id ? ` · ${partnerName.get(m.partner_id)}` : ""}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {isAdmin ? (
            <div className="border-t border-zinc-800/80 p-4">
              <p className="mb-3 text-sm font-medium text-zinc-200">Invitar</p>
              <ActionForm action={invite} submitLabel="Invitar" resetOnSuccess className="flex flex-col gap-3">
                <input name="email" type="email" required placeholder="correo@ejemplo.com" className={inputClass} />
                <div className="grid grid-cols-2 gap-3">
                  <select name="partner_id" className={inputClass}>
                    <option value="">Sin socio</option>
                    {partners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <select name="role" className={inputClass}>
                    <option value="socio">Socio</option>
                    <option value="admin">Administrador</option>
                  </select>
                </div>
              </ActionForm>
              {invites.length > 0 ? (
                <p className="mt-3 text-xs text-zinc-500">Pendientes: {invites.map((i) => i.email).join(", ")}</p>
              ) : null}
            </div>
          ) : null}
        </Card>

        <Card>
          <CardTitle>Permisos de los socios</CardTitle>
          <p className="px-4 pb-3 text-sm text-zinc-400">
            Los administradores pueden todo. Esto define qué pueden hacer los demás socios (a acordar entre los tres).
          </p>
          <div className="px-4 pb-4">
            {isAdmin ? (
              <ActionForm action={updatePermissions} submitLabel="Guardar permisos">
                {PERMISSION_LABELS.map(([k, l]) => (
                  <label key={k} className="flex items-center gap-2 text-sm text-zinc-300">
                    <input type="checkbox" name={k} defaultChecked={perms.raw[k] === true} className="h-4 w-4 accent-emerald-500" />
                    {l}
                  </label>
                ))}
              </ActionForm>
            ) : (
              <ul className="text-sm text-zinc-300">
                {PERMISSION_LABELS.map(([k, l]) => (
                  <li key={k}>
                    {perms.raw[k] ? "✓" : "✗"} {l}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card>
          <CardTitle>Categorías</CardTitle>
          <div className="grid grid-cols-2 gap-4 px-4 pb-3 text-sm">
            {(["ingreso", "gasto"] as const).map((k) => (
              <div key={k}>
                <p className="mb-1 text-xs text-zinc-500">{k === "ingreso" ? "Ingresos" : "Gastos"}</p>
                <ul className="text-zinc-300">
                  {categories
                    .filter((c) => c.kind === k)
                    .map((c) => (
                      <li key={c.id}>{c.name}</li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="px-4 pb-3 text-xs text-zinc-500">Las comisiones de Wise, Fiwind y bancos se registran solas como gasto aparte.</p>
          {isAdmin ? (
            <div className="border-t border-zinc-800/80 p-4">
              <ActionForm action={createCategory} submitLabel="Agregar categoría" resetOnSuccess className="flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-3">
                  <input name="name" required placeholder="Nombre" className={inputClass} />
                  <select name="kind" className={inputClass}>
                    <option value="gasto">Gasto</option>
                    <option value="ingreso">Ingreso</option>
                  </select>
                </div>
              </ActionForm>
            </div>
          ) : null}
        </Card>

        <Card>
          <CardTitle>Socios y parámetros</CardTitle>
          <div className="flex flex-col gap-4 px-4 pb-4">
            <p className="text-sm text-zinc-300">{partners.map((p) => p.name).join(" · ")}</p>
            {isAdmin ? (
              <ActionForm action={createPartner} submitLabel="Agregar socio" resetOnSuccess className="flex flex-col gap-3">
                <input name="name" required placeholder="Nombre" className={inputClass} />
              </ActionForm>
            ) : null}
            {isAdmin ? (
              <ActionForm action={updateStartDate} submitLabel="Guardar fecha">
                <div>
                  <Label htmlFor="fecha_inicio">Inicio del registro</Label>
                  <input id="fecha_inicio" name="fecha_inicio" type="date" defaultValue={startDate} className={inputClass} />
                  <p className="mt-1 text-xs text-zinc-500">Antes de esta fecha sólo se admiten saldos iniciales.</p>
                </div>
              </ActionForm>
            ) : null}
            <Notice>
              Los sueldos se acuerdan por socio y por mes en <a href="/sueldos" className="text-emerald-400">Sueldos</a>. No hay
              importes asumidos.
            </Notice>
          </div>
        </Card>

        <Card>
          <CardTitle>Adicional por rodaje</CardTitle>
          <div className="px-4 pb-4">
            {canShoot ? (
              <ActionForm action={saveShootConfig} submitLabel="Guardar adicional" confirmMessage="¿Cambiar el adicional por rodaje?">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="sc_ben">Lo cobra</Label>
                    <select id="sc_ben" name="beneficiario" defaultValue={shootCfg.beneficiario ?? ""} className={inputClass}>
                      <option value="">Sin definir</option>
                      {partners.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="sc_cur">Moneda</Label>
                    <select id="sc_cur" name="moneda" defaultValue={shootCfg.moneda} className={inputClass}>
                      <option value="ARS">ARS</option>
                      <option value="USD">USD</option>
                    </select>
                  </div>
                </div>
                <div>
                  <Label htmlFor="sc_amount">Importe fijo</Label>
                  <input
                    id="sc_amount"
                    name="importe"
                    inputMode="decimal"
                    placeholder="Sin configurar"
                    defaultValue={shootCfg.importe != null ? String(shootCfg.importe).replace(".", ",") : ""}
                    className={inputClass}
                  />
                </div>
                <div>
                  <Label htmlFor="sc_crit">Rodajes de varios días</Label>
                  <select id="sc_crit" name="criterio" defaultValue={shootCfg.criterio ?? ""} className={inputClass}>
                    <option value="">Sin definir (cada día se carga por separado)</option>
                    <option value="por_jornada">{CRITERION_LABEL.por_jornada}</option>
                    <option value="por_rodaje">{CRITERION_LABEL.por_rodaje}</option>
                  </select>
                </div>
                <p className="text-xs text-zinc-500">Un cambio rige para los rodajes que se carguen desde ahora; los ya cargados conservan su importe.</p>
              </ActionForm>
            ) : (
              <p className="text-sm text-zinc-300">
                {shootCfg.importe != null ? `${shootCfg.moneda} ${shootCfg.importe} por rodaje` : "Importe sin configurar"} ·{" "}
                {shootCfg.criterio ? CRITERION_LABEL[shootCfg.criterio] : "criterio para varios días sin definir"}
              </p>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
