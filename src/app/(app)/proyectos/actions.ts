"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseAmount } from "@/lib/format";
import { findOrCreateByName, friendly } from "@/lib/master";
import { createClient } from "@/lib/supabase/server";

export type FormState = { error?: string; ok?: string };

const uuid = z.uuid();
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
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

function field(formData: FormData, name: string): string | undefined {
  const v = formData.get(name);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

const termsSchema = z
  .array(
    z.object({
      label: z.string().trim().min(1, "Cada hito necesita un nombre.").max(60),
      pct: z.number().positive("Cada porcentaje debe ser mayor a cero.").max(100),
      when: z.enum(["inicio", "finalizacion", "otro"]),
    }),
  )
  .min(1, "El esquema de cobro necesita al menos un hito.")
  .refine((t) => Math.round(t.reduce((s, x) => s + x.pct, 0) * 100) === 10000, "Los porcentajes del esquema de cobro deben sumar 100.")
  .refine((t) => new Set(t.map((x) => x.label.toLowerCase())).size === t.length, "Hay hitos con el mismo nombre.");

// ---------------------------------------------------------------------
// Proyectos
// ---------------------------------------------------------------------
export async function saveProject(_prev: FormState, formData: FormData): Promise<FormState> {
  let terms: unknown;
  try {
    terms = JSON.parse(String(formData.get("payment_terms") ?? "[]"));
  } catch {
    return { error: "Esquema de cobro inválido." };
  }
  const parsed = z
    .object({
      id: uuid.optional(),
      name: z.string().trim().min(2, "Poné un nombre al proyecto.").max(120),
      client: z.string().trim().min(2, "Indicá el cliente.").max(120),
      service_type: optionalText(80),
      description: optionalText(1000),
      currency: z.enum(["ARS", "USD"]),
      start_date: optionalDate,
      end_date: optionalDate,
      status: z.enum(["propuesta", "en_curso", "finalizado", "cancelado"]),
      payment_terms: termsSchema,
    })
    .safeParse({
      id: field(formData, "id"),
      name: field(formData, "name") ?? "",
      client: field(formData, "client") ?? "",
      service_type: field(formData, "service_type"),
      description: field(formData, "description"),
      currency: field(formData, "currency") ?? "ARS",
      start_date: field(formData, "start_date"),
      end_date: field(formData, "end_date"),
      status: field(formData, "status") ?? "propuesta",
      payment_terms: terms,
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  if (d.start_date && d.end_date && d.end_date < d.start_date) return { error: "La finalización no puede ser anterior al inicio." };

  const supabase = await createClient();
  const client = await findOrCreateByName(supabase, "clients", d.client);
  if (!client.id) return { error: friendly(client.error ?? "No se pudo registrar el cliente.") };

  const row = {
    name: d.name,
    client_id: client.id,
    service_type: d.service_type,
    description: d.description,
    currency: d.currency,
    start_date: d.start_date,
    end_date: d.end_date,
    status: d.status,
    payment_terms: d.payment_terms,
  };
  let id = d.id;
  if (id) {
    const { error } = await supabase.from("projects").update(row).eq("id", id);
    if (error) return { error: friendly(error.message) };
  } else {
    const { data, error } = await supabase.from("projects").insert(row).select("id").single();
    if (error) return { error: friendly(error.message) };
    id = data.id as string;
  }
  revalidatePath("/", "layout");
  redirect(`/proyectos/${id}`);
}

// ---------------------------------------------------------------------
// Presupuestos
// ---------------------------------------------------------------------
export async function createBudget(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      project_id: uuid,
      amount,
      issued_on: optionalDate,
      notes: optionalText(1000),
      status: z.enum(["borrador", "enviado", "aprobado"]),
    })
    .safeParse({
      project_id: formData.get("project_id"),
      amount: field(formData, "amount") ?? "",
      issued_on: field(formData, "issued_on"),
      notes: field(formData, "notes"),
      status: field(formData, "status") ?? "borrador",
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.from("budgets").insert(parsed.data);
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: parsed.data.status === "aprobado" ? "Presupuesto cargado y aprobado." : "Presupuesto cargado." };
}

export async function setBudgetStatus(formData: FormData): Promise<void> {
  const id = uuid.parse(formData.get("id"));
  const projectId = uuid.parse(formData.get("project_id"));
  const status = z.enum(["enviado", "aprobado", "rechazado"]).parse(formData.get("status"));
  const supabase = await createClient();
  const { error } = await supabase.from("budgets").update({ status }).eq("id", id);
  revalidatePath("/", "layout");
  const base = `/proyectos/${projectId}?tab=presupuesto`;
  redirect(error ? `${base}&error=${encodeURIComponent(friendly(error.message))}` : base);
}

// ---------------------------------------------------------------------
// Facturas y cobros
// ---------------------------------------------------------------------
export async function createInvoice(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      project_id: uuid,
      issuer_partner_id: uuid,
      number: z.string().trim().min(1, "Indicá el número de factura.").max(40),
      issue_date: isoDate,
      due_date: optionalDate,
      amount,
      concept: optionalText(60),
      description: optionalText(300),
    })
    .safeParse({
      project_id: field(formData, "project_id"),
      issuer_partner_id: field(formData, "issuer_partner_id"),
      number: field(formData, "number") ?? "",
      issue_date: field(formData, "issue_date"),
      due_date: field(formData, "due_date"),
      amount: field(formData, "amount") ?? "",
      concept: field(formData, "concept"),
      description: field(formData, "description"),
    });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.path[0] === "project_id") return { error: "Elegí el proyecto." };
    if (issue?.path[0] === "issuer_partner_id") return { error: "Elegí qué socio emitió la factura." };
    return { error: issue?.message ?? "Datos inválidos." };
  }
  const d = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_invoice", {
    p_project_id: d.project_id,
    p_issuer_partner_id: d.issuer_partner_id,
    p_number: d.number,
    p_issue_date: d.issue_date,
    p_amount: d.amount,
    p_due_date: d.due_date,
    p_concept: d.concept,
    p_description: d.description,
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  redirect(`/facturas/${data as string}?nueva=1`);
}

export async function registerCollection(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      invoice_id: uuid,
      amount,
      date: isoDate,
      to_account_id: uuid,
      description: optionalText(300),
      bank_fee: z
        .string()
        .optional()
        .transform((v, ctx) => {
          if (!v) return null;
          const parsed = parseAmount(v);
          if (parsed === null) {
            ctx.addIssue({ code: "custom", message: "Importe de impuestos descontados inválido." });
            return z.NEVER;
          }
          return Number(parsed) > 0 ? parsed : null;
        }),
      fee_category_id: z
        .string()
        .optional()
        .transform((v) => (v ? v : null))
        .pipe(uuid.nullable()),
    })
    .safeParse({
      invoice_id: formData.get("invoice_id"),
      bank_fee: field(formData, "bank_fee"),
      fee_category_id: field(formData, "fee_category_id"),
      amount: field(formData, "amount") ?? "",
      date: field(formData, "date"),
      to_account_id: field(formData, "to_account_id"),
      description: field(formData, "description"),
    });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.path[0] === "to_account_id") return { error: "Elegí la cuenta que recibió el dinero." };
    return { error: issue?.message ?? "Datos inválidos." };
  }
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("register_collection", {
    p_invoice_id: d.invoice_id,
    p_amount: d.amount,
    p_date: d.date,
    p_to_account_id: d.to_account_id,
    p_description: d.description,
    p_bank_fee: d.bank_fee,
    p_fee_category_id: d.bank_fee ? d.fee_category_id : null,
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  return {
    ok: d.bank_fee
      ? "Cobro registrado. La factura se descuenta por el importe completo y lo que retuvo el banco queda como gasto."
      : "Cobro registrado. La caja de la cuenta receptora ya lo refleja.",
  };
}

/** Imputa un gasto ya registrado a un proyecto y proveedor (no cambia saldos). */
export async function setOperationProject(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z
    .object({
      operation_id: uuid,
      project_id: z
        .string()
        .optional()
        .transform((v) => (v ? v : null))
        .pipe(uuid.nullable()),
      vendor: optionalText(200),
    })
    .safeParse({
      operation_id: formData.get("operation_id"),
      project_id: field(formData, "project_id"),
      vendor: field(formData, "vendor"),
    });
  if (!parsed.success) return { error: "Datos inválidos." };
  const d = parsed.data;
  const supabase = await createClient();
  let vendorId: string | null = null;
  if (d.vendor) {
    const v = await findOrCreateByName(supabase, "vendors", d.vendor);
    if (!v.id) return { error: friendly(v.error ?? "No se pudo registrar el proveedor.") };
    vendorId = v.id;
  }
  const { error } = await supabase.rpc("set_operation_project", {
    p_operation_id: d.operation_id,
    p_project_id: d.project_id,
    p_vendor_id: vendorId,
  });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: d.project_id ? "Gasto imputado al proyecto." : "Se quitó el proyecto del gasto." };
}
