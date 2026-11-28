"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseAmount } from "@/lib/format";
import { findOrCreateByName, friendly } from "@/lib/master";
import { createClient } from "@/lib/supabase/server";

export type FormState = { error?: string; ok?: string };

const uuid = z.uuid();
const optionalUuid = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .pipe(uuid.nullable());
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const optionalDate = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .pipe(isoDate.nullable());
const amount = z.string().transform((v, ctx) => {
  const parsed = parseAmount(v);
  if (!parsed || Number(parsed) <= 0) {
    ctx.addIssue({ code: "custom", message: "Ingresá un importe mayor a cero (hasta 2 decimales)." });
    return z.NEVER;
  }
  return parsed;
});
const optionalAmount = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const parsed = parseAmount(v);
    if (!parsed || Number(parsed) <= 0) {
      ctx.addIssue({ code: "custom", message: "Importe inválido." });
      return z.NEVER;
    }
    return parsed;
  });
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));
const currency = z.enum(["ARS", "USD"]);

function field(formData: FormData, name: string): string | undefined {
  const v = formData.get(name);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

function done(ok: string): FormState {
  revalidatePath("/", "layout");
  return { ok };
}

async function vendorId(name: string | null): Promise<{ id: string | null; error?: string }> {
  if (!name) return { id: null };
  const supabase = await createClient();
  const v = await findOrCreateByName(supabase, "vendors", name);
  if (!v.id) return { id: null, error: friendly(v.error ?? "No se pudo registrar el proveedor.") };
  return { id: v.id };
}

// ---------------------------------------------------------------------
// Pagos de compromisos (sueldos, adicionales, cuotas, recurrentes, proveedores)
// "source" es "acc:<id cuenta>" o "pocket:<id socio>" (pagado de su bolsillo).
// Para un sueldo que todavía no existe se manda partner_id + period.
// ---------------------------------------------------------------------
export async function payObligation(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      obligation_id: optionalUuid,
      partner_id: optionalUuid,
      period: optionalDate,
      currency: currency,
      amount,
      date: isoDate,
      source: z.string().regex(/^(acc|pocket):[0-9a-f-]{36}$/i, "Elegí desde qué cuenta se pagó."),
      description: optionalText(300),
      is_advance: z.boolean(),
    })
    .safeParse({
      obligation_id: field(formData, "obligation_id"),
      partner_id: field(formData, "partner_id"),
      period: field(formData, "period"),
      currency: field(formData, "currency") ?? "ARS",
      amount: field(formData, "amount") ?? "",
      date: field(formData, "date"),
      source: field(formData, "source") ?? "",
      description: field(formData, "description"),
      is_advance: formData.get("is_advance") === "on",
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  const supabase = await createClient();

  let obligationId = d.obligation_id;
  if (!obligationId) {
    if (!d.partner_id || !d.period) return { error: "Falta el compromiso a pagar." };
    const { data, error } = await supabase.rpc("ensure_salary", {
      p_partner_id: d.partner_id,
      p_period: d.period,
      p_currency: d.currency,
    });
    if (error) return { error: friendly(error.message) };
    obligationId = data as string;
  }
  const [kind, id] = d.source.split(":");
  const { error } = await supabase.rpc("pay_obligation", {
    p_obligation_id: obligationId,
    p_amount: d.amount,
    p_date: d.date,
    p_from_account_id: kind === "acc" ? id : null,
    p_out_of_pocket_partner_id: kind === "pocket" ? id : null,
    p_description: d.description,
    p_is_advance: d.is_advance,
  });
  if (error) return { error: friendly(error.message) };
  return done(
    kind === "pocket"
      ? "Pago registrado. Como fue con dinero propio, Meraki le debe el reintegro a ese socio."
      : d.is_advance
        ? "Adelanto registrado."
        : "Pago registrado.",
  );
}

// ---------------------------------------------------------------------
// Sueldos
// ---------------------------------------------------------------------
export async function setSalary(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      partner_id: uuid,
      period: isoDate,
      currency,
      amount,
      due_date: optionalDate,
      notes: optionalText(300),
    })
    .safeParse({
      partner_id: field(formData, "partner_id"),
      period: field(formData, "period"),
      currency: field(formData, "currency") ?? "ARS",
      amount: field(formData, "amount") ?? "",
      due_date: field(formData, "due_date"),
      notes: field(formData, "notes"),
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_salary", {
    p_partner_id: d.partner_id,
    p_period: d.period,
    p_amount: d.amount,
    p_currency: d.currency,
    p_notes: d.notes,
    p_due_date: d.due_date,
  });
  if (error) return { error: friendly(error.message) };
  return done("Sueldo acordado guardado. Queda como compromiso hasta que se pague.");
}

// ---------------------------------------------------------------------
// Rodajes
// ---------------------------------------------------------------------
export async function registerShoot(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({ project_id: uuid, start: isoDate, end: optionalDate, notes: optionalText(300) })
    .safeParse({
      project_id: field(formData, "project_id"),
      start: field(formData, "start"),
      end: field(formData, "end"),
      notes: field(formData, "notes"),
    });
  if (!parsed.success) {
    if (parsed.error.issues[0]?.path[0] === "project_id") return { error: "Elegí el proyecto del rodaje." };
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  const d = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("register_shoot", {
    p_project_id: d.project_id,
    p_start: d.start,
    p_end: d.end && d.end !== d.start ? d.end : null,
    p_notes: d.notes,
    p_confirm: true,
  });
  if (error) return { error: friendly(error.message) };
  const n = Number(data ?? 0);
  return done(n === 1 ? "Rodaje registrado." : `Se registraron ${n} jornadas.`);
}

export async function confirmShoot(formData: FormData): Promise<void> {
  const id = uuid.parse(formData.get("id"));
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_shoot_day", { p_id: id });
  revalidatePath("/", "layout");
  redirect(error ? `/rodajes?error=${encodeURIComponent(friendly(error.message))}` : "/rodajes");
}

export async function voidShoot(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuid.safeParse(formData.get("id"));
  const reason = String(formData.get("reason") ?? "").trim();
  if (!id.success) return { error: "Jornada inválida." };
  if (reason.length < 3) return { error: "Explicá el motivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("void_shoot_day", { p_id: id.data, p_reason: reason });
  if (error) return { error: friendly(error.message) };
  return done("Jornada anulada.");
}

export async function saveShootConfig(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      beneficiario: optionalUuid,
      importe: optionalAmount,
      moneda: currency,
      criterio: z
        .string()
        .optional()
        .transform((v) => (v ? v : null))
        .pipe(z.enum(["por_jornada", "por_rodaje"]).nullable()),
    })
    .safeParse({
      beneficiario: field(formData, "beneficiario"),
      importe: field(formData, "importe"),
      moneda: field(formData, "moneda") ?? "ARS",
      criterio: field(formData, "criterio"),
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("settings")
    .update({
      value: { beneficiario: d.beneficiario, importe: d.importe === null ? null : Number(d.importe), moneda: d.moneda, criterio: d.criterio },
      updated_at: new Date().toISOString(),
    })
    .eq("key", "adicional_rodaje")
    .select("key");
  if (error) return { error: friendly(error.message) };
  if (!data || data.length === 0) return { error: "No tenés permiso para cambiar el adicional por rodaje." };
  return done("Adicional por rodaje actualizado. Las jornadas ya cargadas conservan su importe.");
}

// ---------------------------------------------------------------------
// Compromisos generales
// ---------------------------------------------------------------------
export async function createVendorObligation(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      vendor: z.string().trim().min(2, "Indicá el proveedor.").max(200),
      description: z.string().trim().min(3, "Agregá una descripción breve.").max(300),
      amount,
      currency,
      due_date: optionalDate,
      category_id: optionalUuid,
      project_id: optionalUuid,
      default_account_id: optionalUuid,
      notes: optionalText(500),
    })
    .safeParse({
      vendor: field(formData, "vendor") ?? "",
      description: field(formData, "description") ?? "",
      amount: field(formData, "amount") ?? "",
      currency: field(formData, "currency") ?? "ARS",
      due_date: field(formData, "due_date"),
      category_id: field(formData, "category_id"),
      project_id: field(formData, "project_id"),
      default_account_id: field(formData, "default_account_id"),
      notes: field(formData, "notes"),
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  const v = await vendorId(d.vendor);
  if (!v.id) return { error: v.error ?? "Indicá el proveedor." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_vendor_obligation", {
    p_vendor_id: v.id,
    p_description: d.description,
    p_amount: d.amount,
    p_currency: d.currency,
    p_due_date: d.due_date,
    p_category_id: d.category_id,
    p_project_id: d.project_id,
    p_notes: d.notes,
    p_default_account_id: d.default_account_id,
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  redirect(`/compromisos/${data as string}?nuevo=1`);
}

export async function updateObligation(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({ id: uuid, amount, due_date: optionalDate, description: optionalText(300), notes: optionalText(500) })
    .safeParse({
      id: field(formData, "id"),
      amount: field(formData, "amount") ?? "",
      due_date: field(formData, "due_date"),
      description: field(formData, "description"),
      notes: field(formData, "notes"),
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_obligation", {
    p_id: d.id,
    p_amount: d.amount,
    p_due_date: d.due_date,
    p_description: d.description,
    p_notes: d.notes,
  });
  if (error) return { error: friendly(error.message) };
  return done("Compromiso actualizado.");
}

export async function voidObligation(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuid.safeParse(formData.get("id"));
  const reason = String(formData.get("reason") ?? "").trim();
  if (!id.success) return { error: "Compromiso inválido." };
  if (reason.length < 3) return { error: "Explicá el motivo de la anulación." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("void_obligation", { p_id: id.data, p_reason: reason });
  if (error) return { error: friendly(error.message) };
  return done("Compromiso anulado. Queda en el historial.");
}

// ---------------------------------------------------------------------
// Gastos recurrentes
// ---------------------------------------------------------------------
export async function saveRecurring(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      id: optionalUuid,
      name: z.string().trim().min(2, "Poné un nombre (ej.: Google Drive).").max(120),
      category_id: uuid,
      vendor: optionalText(200),
      partner_id: optionalUuid,
      currency,
      amount,
      variable: z.boolean(),
      frequency: z.enum(["mensual", "bimestral", "trimestral", "semestral", "anual"]),
      start_date: isoDate,
      end_date: optionalDate,
      default_account_id: optionalUuid,
      notes: optionalText(500),
    })
    .safeParse({
      id: field(formData, "id"),
      name: field(formData, "name") ?? "",
      category_id: field(formData, "category_id"),
      vendor: field(formData, "vendor"),
      partner_id: field(formData, "partner_id"),
      currency: field(formData, "currency") ?? "ARS",
      amount: field(formData, "amount") ?? "",
      variable: formData.get("variable") === "on",
      frequency: field(formData, "frequency") ?? "mensual",
      start_date: field(formData, "start_date"),
      end_date: field(formData, "end_date"),
      default_account_id: field(formData, "default_account_id"),
      notes: field(formData, "notes"),
    });
  if (!parsed.success) {
    if (parsed.error.issues[0]?.path[0] === "category_id") return { error: "Elegí la categoría." };
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  const { id, vendor, ...d } = parsed.data;
  const v = await vendorId(vendor);
  if (v.error) return { error: v.error };
  const row = { ...d, vendor_id: v.id };
  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("recurring_expenses").update(row).eq("id", id)
    : await supabase.from("recurring_expenses").insert(row);
  if (error) return { error: friendly(error.message) };
  await supabase.rpc("generate_recurring_obligations", { p_until: null });
  if (id) {
    revalidatePath("/", "layout");
    redirect("/recurrentes");
  }
  return done("Gasto recurrente guardado. Sus vencimientos aparecen en Compromisos.");
}

export async function toggleRecurring(formData: FormData): Promise<void> {
  const id = uuid.parse(formData.get("id"));
  const active = formData.get("active") === "true";
  const supabase = await createClient();
  const { error } = await supabase.from("recurring_expenses").update({ active: !active }).eq("id", id);
  if (!error && !active) await supabase.rpc("generate_recurring_obligations", { p_until: null });
  revalidatePath("/", "layout");
  redirect(error ? `/recurrentes?error=${encodeURIComponent(friendly(error.message))}` : "/recurrentes");
}

// ---------------------------------------------------------------------
// Equipamiento y cuotas
// ---------------------------------------------------------------------
export async function createEquipment(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      name: z.string().trim().min(2, "Poné un nombre (ej.: Notebook de Maru).").max(120),
      purchase_date: isoDate,
      total: amount,
      currency,
      installments: z.coerce.number().int().min(1, "Al menos 1 cuota.").max(120, "Hasta 120 cuotas."),
      installment_amount: optionalAmount,
      first_due: isoDate,
      partner_id: optionalUuid,
      vendor: optionalText(200),
      category_id: optionalUuid,
      default_account_id: optionalUuid,
      notes: optionalText(500),
    })
    .safeParse({
      name: field(formData, "name") ?? "",
      purchase_date: field(formData, "purchase_date"),
      total: field(formData, "total") ?? "",
      currency: field(formData, "currency") ?? "ARS",
      installments: field(formData, "installments") ?? "1",
      installment_amount: field(formData, "installment_amount"),
      first_due: field(formData, "first_due"),
      partner_id: field(formData, "partner_id"),
      vendor: field(formData, "vendor"),
      category_id: field(formData, "category_id"),
      default_account_id: field(formData, "default_account_id"),
      notes: field(formData, "notes"),
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  const v = await vendorId(d.vendor);
  if (v.error) return { error: v.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_equipment", {
    p_name: d.name,
    p_purchase_date: d.purchase_date,
    p_total: d.total,
    p_currency: d.currency,
    p_installments: d.installments,
    p_first_due: d.first_due,
    p_installment_amount: d.installment_amount,
    p_partner_id: d.partner_id,
    p_vendor_id: v.id,
    p_category_id: d.category_id,
    p_notes: d.notes,
    p_default_account_id: d.default_account_id,
  });
  if (error) return { error: friendly(error.message) };
  return done(
    d.installments > 1
      ? `Equipo registrado con ${d.installments} cuotas. Cada cuota es un compromiso hasta que se paga.`
      : "Equipo registrado. El pago queda como compromiso hasta que se registre.",
  );
}
