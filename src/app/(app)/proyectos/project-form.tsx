"use client";

import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { inputClass, Label } from "@/components/ui";
import { DEFAULT_TERMS, PROJECT_STATUS_LABEL, WHEN_LABEL } from "@/lib/projects";
import type { PaymentTerm, Project, ProjectStatus } from "@/lib/types";
import { saveProject } from "./actions";

const PRESETS: { key: string; label: string; terms: PaymentTerm[] }[] = [
  { key: "50-50", label: "50% anticipo y 50% al finalizar (predeterminado)", terms: DEFAULT_TERMS },
  {
    key: "100-fin",
    label: "100% al finalizar",
    terms: [{ label: "Pago al finalizar", pct: 100, when: "finalizacion" }],
  },
  {
    key: "100-inicio",
    label: "100% por adelantado",
    terms: [{ label: "Pago anticipado", pct: 100, when: "inicio" }],
  },
  { key: "custom", label: "Personalizado", terms: [] },
];

function presetOf(terms: PaymentTerm[]): string {
  const same = (a: PaymentTerm[], b: PaymentTerm[]) =>
    a.length === b.length && a.every((t, i) => t.label === b[i].label && Number(t.pct) === b[i].pct && (t.when ?? "otro") === b[i].when);
  return PRESETS.find((p) => p.key !== "custom" && same(terms, p.terms))?.key ?? "custom";
}

export function ProjectForm({
  project,
  clientName,
  clients,
  hasMovements = false,
}: {
  project?: Project;
  clientName?: string;
  clients: string[];
  /** Si ya tiene presupuestos o facturas no se puede cambiar la moneda. */
  hasMovements?: boolean;
}) {
  const initial = project?.payment_terms?.length ? project.payment_terms : DEFAULT_TERMS;
  const [preset, setPreset] = useState(presetOf(initial));
  const [terms, setTerms] = useState<PaymentTerm[]>(initial.map((t) => ({ ...t, when: t.when ?? "otro" })));
  const total = terms.reduce((s, t) => s + (Number(t.pct) || 0), 0);

  function pick(key: string) {
    setPreset(key);
    const p = PRESETS.find((x) => x.key === key);
    if (p && p.key !== "custom") setTerms(p.terms.map((t) => ({ ...t })));
  }
  function update(i: number, patch: Partial<PaymentTerm>) {
    setPreset("custom");
    setTerms((prev) => prev.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  }

  return (
    <ActionForm
      action={saveProject}
      submitLabel={project ? "Guardar cambios" : "Crear proyecto"}
      confirmMessage={project ? "¿Guardar los cambios del proyecto?" : "¿Crear el proyecto?"}
    >
      {project ? <input type="hidden" name="id" value={project.id} /> : null}
      <input type="hidden" name="payment_terms" value={JSON.stringify(terms.map((t) => ({ ...t, pct: Number(t.pct) })))} />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <Label htmlFor="name">Nombre del proyecto</Label>
          <input id="name" name="name" required minLength={2} maxLength={120} defaultValue={project?.name} className={inputClass} placeholder="Ej.: Video institucional 2027" />
        </div>
        <div>
          <Label htmlFor="client">Cliente</Label>
          <input id="client" name="client" required minLength={2} maxLength={120} list="clients-list" defaultValue={clientName} className={inputClass} placeholder="Elegí o escribí uno nuevo" autoComplete="off" />
          <datalist id="clients-list">
            {clients.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
        <div>
          <Label htmlFor="service_type">Tipo de servicio</Label>
          <input id="service_type" name="service_type" maxLength={80} defaultValue={project?.service_type ?? undefined} className={inputClass} placeholder="Ej.: Video, fotografía, streaming" />
        </div>
        <div>
          <Label htmlFor="currency">Moneda</Label>
          {hasMovements ? (
            <>
              <input type="hidden" name="currency" value={project?.currency} />
              <p className="py-2.5 text-sm text-zinc-300">
                {project?.currency === "USD" ? "Dólares (USD)" : "Pesos (ARS)"}{" "}
                <span className="text-xs text-zinc-500">· no se cambia porque ya tiene presupuestos o facturas</span>
              </p>
            </>
          ) : (
            <select id="currency" name="currency" defaultValue={project?.currency ?? "ARS"} className={inputClass}>
              <option value="ARS">Pesos (ARS)</option>
              <option value="USD">Dólares (USD)</option>
            </select>
          )}
        </div>
        <div>
          <Label htmlFor="status">Estado</Label>
          <select id="status" name="status" defaultValue={project?.status ?? "propuesta"} className={inputClass}>
            {(Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[]).map((s) => (
              <option key={s} value={s}>
                {PROJECT_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="start_date">Fecha de inicio</Label>
          <input id="start_date" name="start_date" type="date" defaultValue={project?.start_date ?? undefined} className={inputClass} />
        </div>
        <div>
          <Label htmlFor="end_date">Fecha de finalización</Label>
          <input id="end_date" name="end_date" type="date" defaultValue={project?.end_date ?? undefined} className={inputClass} />
        </div>
        <div className="md:col-span-2">
          <Label htmlFor="description">Descripción</Label>
          <textarea id="description" name="description" rows={2} maxLength={1000} defaultValue={project?.description ?? undefined} className={inputClass} />
        </div>
      </div>

      <fieldset className="rounded-xl border border-zinc-800 p-3">
        <legend className="px-1 text-sm text-zinc-300">Esquema de cobro</legend>
        <Label htmlFor="terms_preset">Condiciones</Label>
        <select id="terms_preset" value={preset} onChange={(e) => pick(e.target.value)} className={inputClass}>
          {PRESETS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>

        <ul className="mt-3 flex flex-col gap-2" data-confirm-skip={preset !== "custom" ? "" : undefined}>
          {terms.map((t, i) => (
            <li key={i} className="grid grid-cols-[1fr_5.5rem] gap-2 md:grid-cols-[1fr_6rem_10rem_auto]">
              <input aria-label={`Hito ${i + 1}`} value={t.label} onChange={(e) => update(i, { label: e.target.value })} required maxLength={60} className={inputClass} />
              <div className="relative">
                <input
                  aria-label={`% hito ${i + 1}`}
                  inputMode="decimal"
                  value={String(t.pct)}
                  onChange={(e) => update(i, { pct: Number(e.target.value.replace(",", ".")) || 0 })}
                  required
                  className={`${inputClass} pr-7 text-right tabular-nums`}
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-zinc-500">%</span>
              </div>
              <select aria-label={`Momento hito ${i + 1}`} value={t.when ?? "otro"} onChange={(e) => update(i, { when: e.target.value as PaymentTerm["when"] })} className={`${inputClass} col-span-2 md:col-span-1`}>
                {Object.entries(WHEN_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              {terms.length > 1 ? (
                <button type="button" onClick={() => { setPreset("custom"); setTerms((prev) => prev.filter((_, j) => j !== i)); }} className="col-span-2 text-left text-xs text-rose-300 md:col-span-1 md:text-sm">
                  Quitar
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="mt-2 flex items-center justify-between text-sm">
          <button
            type="button"
            className="text-emerald-400"
            onClick={() => {
              setPreset("custom");
              setTerms((prev) => [...prev, { label: `Hito ${prev.length + 1}`, pct: Math.max(0, 100 - total), when: "otro" }]);
            }}
          >
            + Agregar hito
          </button>
          <span className={total === 100 ? "text-zinc-400" : "text-amber-300"}>Total: {total}%</span>
        </div>
        <p className="mt-2 text-xs text-zinc-500">
          Al emitir cada factura se elige a qué hito corresponde, para ver cuánto falta facturar y cobrar de cada uno.
        </p>
      </fieldset>
    </ActionForm>
  );
}
