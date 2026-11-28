"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseAmount } from "@/lib/format";
import { friendly } from "@/lib/master";
import { createClient } from "@/lib/supabase/server";

export type FormState = { error?: string; ok?: string };

const uuid = z.uuid();
const ym = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes inválido");

function field(formData: FormData, name: string): string | undefined {
  const v = formData.get(name);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

function done(ok: string): FormState {
  revalidatePath("/", "layout");
  return { ok };
}

/** Importe de reserva: vacío = aceptar la propuesta. Admite 0. */
function reserveAmount(v: string | undefined): { value: string | null; error?: string } {
  if (!v) return { value: null };
  if (/^0+([.,]0+)?$/.test(v.replace(/\s|\$/g, ""))) return { value: "0" };
  const parsed = parseAmount(v);
  if (parsed === null) return { value: null, error: "Importe de reserva inválido." };
  return { value: parsed };
}

export async function startClosing(formData: FormData): Promise<void> {
  const month = ym.parse(formData.get("month"));
  const supabase = await createClient();
  const { error } = await supabase.rpc("start_closing", { p_period: `${month}-01` });
  revalidatePath("/", "layout");
  if (error) redirect(`/cierres?error=${encodeURIComponent(friendly(error.message))}`);
  redirect(`/cierres/${month}`);
}

export async function markStep(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuid.safeParse(formData.get("closing_id"));
  const step = field(formData, "step");
  if (!id.success || !step) return { error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_closing_step", { p_closing_id: id.data, p_step: step, p_note: field(formData, "note") ?? null });
  if (error) return { error: friendly(error.message) };
  return done("Paso marcado como revisado.");
}

export async function unmarkStep(formData: FormData): Promise<void> {
  const id = uuid.parse(formData.get("closing_id"));
  const step = String(formData.get("step") ?? "");
  const month = ym.parse(formData.get("month"));
  const supabase = await createClient();
  const { error } = await supabase.rpc("unmark_closing_step", { p_closing_id: id, p_step: step });
  revalidatePath("/", "layout");
  if (error) redirect(`/cierres/${month}?error=${encodeURIComponent(friendly(error.message))}`);
  redirect(`/cierres/${month}#${step}`);
}

export async function setReserve(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuid.safeParse(formData.get("closing_id"));
  if (!id.success) return { error: "Cierre inválido." };
  const ars = reserveAmount(field(formData, "reserve_ARS"));
  const usd = reserveAmount(field(formData, "reserve_USD"));
  if (ars.error || usd.error) return { error: ars.error ?? usd.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_closing_reserve", {
    p_closing_id: id.data,
    p_ars: ars.value,
    p_usd: usd.value,
    p_note: field(formData, "note") ?? null,
  });
  if (error) return { error: friendly(error.message) };
  return done("Caja y reserva confirmadas.");
}

export async function closePeriod(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuid.safeParse(formData.get("closing_id"));
  const month = ym.safeParse(formData.get("month"));
  if (!id.success || !month.success) return { error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("close_period", { p_closing_id: id.data, p_notes: field(formData, "notes") ?? null });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/", "layout");
  redirect(`/cierres/${month.data}?cerrado=1`);
}

export async function reopenPeriod(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuid.safeParse(formData.get("closing_id"));
  const reason = field(formData, "reason") ?? "";
  if (!id.success) return { error: "Cierre inválido." };
  if (reason.length < 3) return { error: "Explicá el motivo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reopen_period", { p_closing_id: id.data, p_reason: reason });
  if (error) return { error: friendly(error.message) };
  return done("Listo. El cierre anterior queda en el historial.");
}

export async function reviewAdjustment(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = z.coerce.number().int().positive().safeParse(formData.get("adjustment_id"));
  const note = field(formData, "note") ?? "";
  if (!id.success) return { error: "Ajuste inválido." };
  if (note.length < 3) return { error: "Agregá una nota de revisión." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("review_period_adjustment", { p_id: id.data, p_note: note });
  if (error) return { error: friendly(error.message) };
  return done("Ajuste revisado.");
}
