import type { InvoiceProjectOption } from "@/app/(app)/facturas/invoice-form";
import { getPermissions, getSession, getStartDate } from "./data";
import { toNumber } from "./format";
import { milestoneProgress } from "./projects";
import type { InvoiceView, Partner, ProjectSummary } from "./types";

/** Datos para el formulario de factura: proyectos abiertos con lo que falta facturar de cada hito. */
export async function getInvoiceFormData(projectId?: string) {
  const { supabase, member } = await getSession();
  let pq = supabase.from("v_projects").select("*").neq("status", "cancelado").order("number", { ascending: false });
  if (projectId) pq = pq.eq("id", projectId);
  let iq = supabase.from("v_invoices").select("*").eq("voided", false);
  if (projectId) iq = iq.eq("project_id", projectId);
  const [{ data: projects }, { data: invoices }, { data: partners }, perms, startDate] = await Promise.all([
    pq,
    iq,
    supabase.from("partners").select("*").eq("active", true).order("name"),
    getPermissions(),
    getStartDate(),
  ]);
  const inv = (invoices ?? []) as InvoiceView[];
  const options: InvoiceProjectOption[] = ((projects ?? []) as ProjectSummary[]).map((p) => {
    const budget = p.approved_budget === null ? null : toNumber(p.approved_budget);
    const progress = milestoneProgress(p.payment_terms, budget, inv.filter((i) => i.project_id === p.id));
    const remaining: Record<string, number> = {};
    if (budget !== null) for (const r of progress.rows) remaining[r.label] = Math.max(0, Math.round(((r.expected ?? 0) - r.invoiced) * 100) / 100);
    return {
      id: p.id,
      name: p.name,
      client: p.client_name,
      currency: p.currency,
      terms: p.payment_terms,
      remaining,
      toInvoice: p.to_invoice === null ? null : toNumber(p.to_invoice),
    };
  });
  const allPartners = (partners ?? []) as Partner[];
  // Cada socio emite a su nombre; administración puede cargar la de cualquiera.
  const issuers = perms.isAdmin ? allPartners : allPartners.filter((p) => p.id === member?.partner_id);
  return {
    options,
    issuers,
    defaultPartnerId: member?.partner_id ?? null,
    // Facturas anteriores al inicio del registro: sólo quien puede cargar saldos iniciales.
    minDate: perms.can("registrar_apertura") ? null : startDate,
  };
}
