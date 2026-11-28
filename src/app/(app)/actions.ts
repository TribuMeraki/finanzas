"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseAmount } from "@/lib/format";
import { findOrCreateByName } from "@/lib/master";
import { createClient } from "@/lib/supabase/server";

export type FormState = { error?: string; ok?: string };

const uuid = z.uuid();
const optionalUuid = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .pipe(z.uuid().nullable());
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const amount = z
  .string()
  .transform((v, ctx) => {
    const parsed = parseAmount(v);
    if (!parsed || Number(parsed) <= 0) {
      ctx.addIssue({ code: "custom", message: "Ingresá un importe mayor a cero (hasta 2 decimales)." });
      return z.NEVER;
    }
    return parsed;
  });

function friendly(message: string): string {
  // Los mensajes de las funciones SQL ya están en español; limpiamos prefijos técnicos.
  return message.replace(/^.*?ERROR:\s*/, "").replace(/^Acceso denegado: /, "No tenés permiso: ");
}

function field(formData: FormData, name: string): string | undefined {
  const v = formData.get(name);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

const operationSchema = z.object({
  kind: z.enum([
    "ingreso",
    "egreso",
    "transferencia",
    "gasto_bolsillo",
    "reintegro",
    "aporte",
    "prestamo_recibido",
    "devolucion_prestamo",
    "cambio_moneda",
  ]),
  effective_date: isoDate,
  amount,
  description: z.string().trim().min(3, "Agregá una descripción breve.").max(300),
  from_account_id: optionalUuid,
  to_account_id: optionalUuid,
  partner_id: optionalUuid,
  category_id: optionalUuid,
  counterparty: z.string().trim().max(200).optional(),
  project_id: optionalUuid,
  status: z.enum(["confirmado", "pendiente", "borrador"]),
  currency: z.enum(["ARS", "USD"]),
  amount_to: z.union([amount, z.undefined()]),
  fee_amount: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      const parsed = parseAmount(v);
      if (parsed === null) {
        ctx.addIssue({ code: "custom", message: "Comisión inválida." });
        return z.NEVER;
      }
      return parsed;
    }),
});

export async function createOperation(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = operationSchema.safeParse({
    kind: field(formData, "kind"),
    effective_date: field(formData, "effective_date"),
    amount: field(formData, "amount") ?? "",
    description: field(formData, "description") ?? "",
    from_account_id: field(formData, "from_account_id"),
    to_account_id: field(formData, "to_account_id"),
    partner_id: field(formData, "partner_id"),
    category_id: field(formData, "category_id"),
    counterparty: field(formData, "counterparty"),
    project_id: field(formData, "project_id"),
    status: field(formData, "status") ?? "confirmado",
    currency: field(formData, "currency") ?? "ARS",
    amount_to: field(formData, "amount_to"),
    fee_amount: field(formData, "fee_amount"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  if (d.kind === "cambio_moneda" && !d.amount_to) return { error: "Indicá cuánto se recibió en la cuenta destino." };

  const supabase = await createClient();
  const isCost = d.kind === "egreso" || d.kind === "gasto_bolsillo";
  // El proveedor se registra (o se reutiliza) a partir de la contraparte de un gasto.
  let vendorId: string | null = null;
  if (isCost && d.counterparty && d.counterparty.length >= 2) {
    const v = await findOrCreateByName(supabase, "vendors", d.counterparty);
    if (v.error) return { error: friendly(v.error) };
    vendorId = v.id;
  }
  const { data, error } = await supabase.rpc("create_operation", {
    p_kind: d.kind,
    p_effective_date: d.effective_date,
    p_amount: d.amount,
    p_description: d.description,
    p_from_account_id: d.from_account_id,
    p_to_account_id: d.to_account_id,
    p_partner_id: d.partner_id,
    p_category_id: d.category_id,
    p_counterparty: d.counterparty ?? null,
    p_status: d.status,
    p_currency: d.currency,
    p_amount_to: d.kind === "cambio_moneda" ? d.amount_to : null,
    p_fee_amount: d.kind === "cambio_moneda" || d.kind === "transferencia" ? d.fee_amount : null,
    p_project_id: isCost ? d.project_id : null,
    p_vendor_id: vendorId,
  });
  if (error) return { error: friendly(error.message) };

  revalidatePath("/", "layout");
  redirect(`/movimientos/${data as string}?nuevo=1`);
}

export async function confirmOperation(formData: FormData): Promise<void> {
  const id = uuid.parse(formData.get("id"));
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_operation", { p_id: id });
  revalidatePath("/", "layout");
  if (error) redirect(`/movimientos/${id}?error=${encodeURIComponent(friendly(error.message))}`);
  redirect(`/movimientos/${id}`);
}

export async function voidOperation(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuid.safeParse(formData.get("id"));
  const reason = String(formData.get("reason") ?? "").trim();
  if (!id.success) return { error: "Operación inválida." };
  if (reason.length < 3) return { error: "Explicá el motivo de la anulación." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("void_operation", { p_id: id.data, p_reason: reason, p_date: null });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  redirect(data ? `/movimientos/${data as string}` : `/movimientos/${id.data}`);
}

export async function recordReconciliation(_prev: FormState, formData: FormData): Promise<FormState> {
  const schema = z.object({
    account_id: uuid,
    as_of: isoDate,
    bank_balance: z.string().transform((v, ctx) => {
      const neg = v.trim().startsWith("-");
      const parsed = parseAmount(v.replace(/^-/, ""));
      if (parsed === null) {
        ctx.addIssue({ code: "custom", message: "Ingresá el saldo que muestra el banco." });
        return z.NEVER;
      }
      return neg ? `-${parsed}` : parsed;
    }),
    note: z.string().trim().max(300).optional(),
    adjust: z.boolean(),
  });
  const parsed = schema.safeParse({
    account_id: formData.get("account_id"),
    as_of: field(formData, "as_of"),
    bank_balance: field(formData, "bank_balance") ?? "",
    note: field(formData, "note"),
    adjust: formData.get("adjust") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_reconciliation", {
    p_account_id: d.account_id,
    p_as_of: d.as_of,
    p_bank_balance: d.bank_balance,
    p_note: d.note ?? null,
    p_create_adjustment: d.adjust,
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: "Conciliación registrada." };
}

export async function saveOpening(_prev: FormState, formData: FormData): Promise<FormState> {
  const date = isoDate.safeParse(field(formData, "effective_date"));
  if (!date.success) return { error: "Fecha de apertura inválida." };

  const entries: { account: string; amount: string }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("amount:") || typeof value !== "string" || value.trim() === "") continue;
    const account = key.slice("amount:".length);
    const parsed = parseAmount(value);
    if (!uuid.safeParse(account).success || parsed === null) return { error: `Importe inválido: "${value}".` };
    if (Number(parsed) > 0) entries.push({ account, amount: parsed });
  }
  if (entries.length === 0) return { error: "Cargá al menos un saldo mayor a cero." };

  const supabase = await createClient();
  for (const e of entries) {
    const { error } = await supabase.rpc("create_operation", {
      p_kind: "apertura",
      p_effective_date: date.data,
      p_amount: e.amount,
      p_description: "Saldo inicial (cierre de diciembre 2026)",
      p_from_account_id: null,
      p_to_account_id: e.account,
      p_partner_id: null,
      p_category_id: null,
      p_counterparty: null,
      p_status: "confirmado",
      p_currency: "ARS",
      p_amount_to: null,
      p_fee_amount: null,
      p_project_id: null,
      p_vendor_id: null,
    });
    if (error) {
      revalidatePath("/", "layout");
      return { error: friendly(error.message) };
    }
  }
  revalidatePath("/", "layout");
  return { ok: `Se registraron ${entries.length} saldo(s) inicial(es).` };
}

// ---------------------------------------------------------------------
// Configuración (administradores; RLS lo hace cumplir en la base)
// ---------------------------------------------------------------------

const feePct = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const parsed = parseAmount(v);
    if (parsed === null || Number(parsed) >= 100) {
      ctx.addIssue({ code: "custom", message: "Comisión inválida: usá un porcentaje, por ejemplo 1,5." });
      return z.NEVER;
    }
    return parsed;
  });

export async function createAccount(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      partner_id: optionalUuid,
      name: z.string().trim().min(2, "Poné un nombre a la cuenta.").max(80),
      bank: z.string().trim().max(80).optional(),
      currency: z.enum(["ARS", "USD"]),
      fee_pct: feePct,
    })
    .safeParse({
      partner_id: field(formData, "partner_id"),
      name: field(formData, "name") ?? "",
      bank: field(formData, "bank"),
      currency: formData.get("currency") ?? "ARS",
      fee_pct: field(formData, "fee_pct"),
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.from("accounts").insert(parsed.data);
  if (error) return { error: error.code === "23505" ? "Ya existe una cuenta con ese nombre." : friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: "Cuenta creada." };
}

export async function updateAccountFee(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuid.safeParse(formData.get("id"));
  const fee = feePct.safeParse(field(formData, "fee_pct"));
  if (!id.success) return { error: "Cuenta inválida." };
  if (!fee.success) return { error: fee.error.issues[0]?.message ?? "Comisión inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("accounts").update({ fee_pct: fee.data }).eq("id", id.data);
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: fee.data === null ? "Comisión borrada." : `Comisión guardada: ${fee.data}%.` };
}

export async function toggleAccount(formData: FormData): Promise<void> {
  const id = uuid.parse(formData.get("id"));
  const active = formData.get("active") === "true";
  const supabase = await createClient();
  await supabase.from("accounts").update({ active: !active }).eq("id", id);
  revalidatePath("/", "layout");
}

export async function invite(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({ email: z.email(), partner_id: optionalUuid, role: z.enum(["admin", "socio"]) })
    .safeParse({
      email: String(formData.get("email") ?? "").trim().toLowerCase(),
      partner_id: field(formData, "partner_id"),
      role: formData.get("role") ?? "socio",
    });
  if (!parsed.success) return { error: "Correo inválido." };
  const supabase = await createClient();
  const { error } = await supabase.from("invitations").upsert(parsed.data);
  if (error) return { error: friendly(error.message) };
  revalidatePath("/configuracion");
  return { ok: `Invitación registrada. ${parsed.data.email} ya puede ingresar con su correo.` };
}

export async function updateMember(formData: FormData): Promise<void> {
  const id = uuid.parse(formData.get("user_id"));
  const role = z.enum(["admin", "socio"]).parse(formData.get("role"));
  const partner = optionalUuid.parse(field(formData, "partner_id"));
  const active = formData.get("active") === "on";
  const supabase = await createClient();
  await supabase.from("members").update({ role, partner_id: partner, active }).eq("user_id", id);
  revalidatePath("/configuracion");
}

export async function createCategory(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({ name: z.string().trim().min(2).max(60), kind: z.enum(["ingreso", "gasto"]) })
    .safeParse({ name: field(formData, "name") ?? "", kind: formData.get("kind") });
  if (!parsed.success) return { error: "Nombre de categoría inválido." };
  const supabase = await createClient();
  const { error } = await supabase.from("categories").insert(parsed.data);
  if (error) return { error: error.code === "23505" ? "Esa categoría ya existe." : friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: "Categoría creada." };
}

export async function createPartner(_prev: FormState, formData: FormData): Promise<FormState> {
  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 2) return { error: "Nombre inválido." };
  const supabase = await createClient();
  const { error } = await supabase.from("partners").insert({ name });
  if (error) return { error: error.code === "23505" ? "Ese socio ya existe." : friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: "Socio agregado." };
}

// Deben coincidir con las casillas de Configuración. Antes faltaban
// gestionar_sueldos y configurar_adicional, y al guardar se perdían.
const PERMISSIONS = [
  "registrar_apertura",
  "anular_confirmados",
  "ajustar_conciliacion",
  "ver_auditoria",
  "gestionar_sueldos",
  "configurar_adicional",
  "cerrar_periodos",
] as const;

export async function updatePermissions(_prev: FormState, formData: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data: current } = await supabase.from("settings").select("value").eq("key", "permisos").maybeSingle();
  const value = {
    ...((current?.value as Record<string, unknown> | null) ?? {}),
    ...Object.fromEntries(PERMISSIONS.map((p) => [p, formData.get(p) === "on"])),
  };
  const { error } = await supabase.from("settings").update({ value, updated_at: new Date().toISOString() }).eq("key", "permisos");
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: "Permisos actualizados." };
}

export async function updateStartDate(_prev: FormState, formData: FormData): Promise<FormState> {
  const d = isoDate.safeParse(field(formData, "fecha_inicio"));
  if (!d.success) return { error: "Fecha inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("settings").update({ value: d.data, updated_at: new Date().toISOString() }).eq("key", "fecha_inicio");
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: "Fecha de inicio actualizada." };
}
