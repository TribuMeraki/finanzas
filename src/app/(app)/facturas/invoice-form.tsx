"use client";

import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { inputClass, Label, Notice } from "@/components/ui";
import { money } from "@/lib/format";
import type { Currency, PaymentTerm } from "@/lib/types";
import { createInvoice } from "../proyectos/actions";

export type InvoiceProjectOption = {
  id: string;
  name: string;
  client: string;
  currency: Currency;
  terms: PaymentTerm[];
  /** Lo que falta facturar de cada hito según el presupuesto aprobado. */
  remaining: Record<string, number>;
  toInvoice: number | null;
};

const fmt2 = (n: number) => n.toFixed(2).replace(".", ",");

export function InvoiceForm({
  projects,
  fixedProjectId,
  partners,
  defaultPartnerId,
  today,
  minDate,
}: {
  projects: InvoiceProjectOption[];
  fixedProjectId?: string;
  partners: { id: string; name: string }[];
  defaultPartnerId: string | null;
  today: string;
  minDate: string | null;
}) {
  const [projectId, setProjectId] = useState(fixedProjectId ?? (projects.length === 1 ? projects[0].id : ""));
  const project = projects.find((p) => p.id === projectId);
  const firstOpen = project?.terms.find((t) => (project.remaining[t.label] ?? 1) > 0)?.label ?? project?.terms[0]?.label ?? "";
  const [concept, setConcept] = useState<string>(firstOpen);
  const [amount, setAmount] = useState(() => {
    const r = project?.remaining[firstOpen];
    return r && r > 0 ? fmt2(r) : "";
  });

  function chooseProject(id: string) {
    setProjectId(id);
    const p = projects.find((x) => x.id === id);
    const c = p?.terms.find((t) => (p.remaining[t.label] ?? 1) > 0)?.label ?? p?.terms[0]?.label ?? "";
    setConcept(c);
    const r = p?.remaining[c];
    setAmount(r && r > 0 ? fmt2(r) : "");
  }
  function chooseConcept(c: string) {
    setConcept(c);
    const r = project?.remaining[c];
    if (r && r > 0) setAmount(fmt2(r));
  }

  const suggested = project && concept ? project.remaining[concept] : undefined;

  return (
    <ActionForm action={createInvoice} submitLabel="Registrar factura" confirmMessage="¿Registrar la factura?">
      {fixedProjectId ? (
        <input type="hidden" name="project_id" value={fixedProjectId} />
      ) : (
        <div>
          <Label htmlFor="project_id">Proyecto</Label>
          <select id="project_id" name="project_id" required value={projectId} onChange={(e) => chooseProject(e.target.value)} className={inputClass}>
            <option value="">Elegí un proyecto</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.client} ({p.currency})
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <Label htmlFor="issuer_partner_id">Socio que emitió la factura</Label>
          <select id="issuer_partner_id" name="issuer_partner_id" required defaultValue={defaultPartnerId ?? ""} className={inputClass}>
            {partners.length > 1 ? <option value="">Elegí un socio</option> : null}
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="number">Número de factura</Label>
          <input id="number" name="number" required maxLength={40} autoComplete="off" className={inputClass} placeholder="Ej.: C 0001-00000123" />
        </div>
        {project && project.terms.length > 0 ? (
          <div>
            <Label htmlFor="concept">Corresponde a</Label>
            <select id="concept" name="concept" value={concept} onChange={(e) => chooseConcept(e.target.value)} className={inputClass}>
              {project.terms.map((t) => (
                <option key={t.label} value={t.label}>
                  {t.label} ({t.pct}%)
                </option>
              ))}
              <option value="">Otro concepto (adicional, extra)</option>
            </select>
          </div>
        ) : null}
        <div>
          <Label htmlFor="amount">Importe{project ? ` (${project.currency})` : ""}</Label>
          <input id="amount" name="amount" required inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" className={`${inputClass} text-xl font-semibold tabular-nums`} />
          {project && suggested !== undefined ? (
            <p className="mt-1 text-xs text-zinc-500">
              {suggested > 0 ? `Falta facturar ${money(suggested, project.currency)} de este hito.` : "Este hito ya está facturado completo."}
            </p>
          ) : project && project.toInvoice === null ? (
            <p className="mt-1 text-xs text-zinc-500">El proyecto no tiene presupuesto aprobado: no hay importe sugerido.</p>
          ) : null}
        </div>
        <div>
          <Label htmlFor="issue_date">Fecha de emisión</Label>
          <input id="issue_date" name="issue_date" type="date" required defaultValue={minDate && today < minDate ? minDate : today} min={minDate ?? undefined} className={inputClass} />
        </div>
        <div>
          <Label htmlFor="due_date">Vencimiento (opcional)</Label>
          <input id="due_date" name="due_date" type="date" className={inputClass} />
        </div>
        <div className="md:col-span-2">
          <Label htmlFor="description">Nota (opcional)</Label>
          <input id="description" name="description" maxLength={300} className={inputClass} />
        </div>
      </div>
      <Notice>Emitir una factura no cambia la caja: queda como saldo por cobrar hasta que registres el cobro.</Notice>
    </ActionForm>
  );
}
