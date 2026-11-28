"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";

type Line = { label: string; value: string };
type Pending = { form: HTMLFormElement; submitter: HTMLElement | null; lines: Line[]; title: string };

function labelFor(form: HTMLFormElement, el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string {
  if (el.id) {
    const l = form.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l?.textContent) return l.textContent.trim();
  }
  const wrapping = el.closest("label");
  if (wrapping?.textContent) return wrapping.textContent.trim();
  return el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.name;
}

/** Resume los campos visibles del formulario para mostrarlos antes de confirmar. */
function summarize(form: HTMLFormElement): Line[] {
  const lines: Line[] = [];
  for (const el of Array.from(form.elements)) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue;
    if (el.type === "hidden" || el.type === "submit" || el.disabled) continue;
    if (el.closest("[data-confirm-skip]")) continue;
    let value: string;
    if (el instanceof HTMLSelectElement) value = el.selectedOptions[0]?.textContent?.trim() ?? "";
    else if (el instanceof HTMLInputElement && el.type === "checkbox") value = el.checked ? "Sí" : "No";
    else value = el.value.trim();
    if (!value) continue;
    lines.push({ label: labelFor(form, el), value });
  }
  return lines;
}

/**
 * Doble confirmación: intercepta el envío, muestra un resumen y sólo envía si
 * la persona confirma. Se usa en todos los formularios que cambian datos.
 */
export function useConfirmSubmit(defaultTitle = "¿Estás seguro?") {
  const [pending, setPending] = useState<Pending | null>(null);
  const confirmed = useRef(false);

  function onSubmit(e: FormEvent<HTMLFormElement>, title?: string) {
    if (confirmed.current) {
      confirmed.current = false;
      return;
    }
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.reportValidity()) return;
    const submitter = (e.nativeEvent as SubmitEvent).submitter ?? null;
    const action = submitter?.textContent?.trim();
    setPending({
      form,
      submitter,
      title: title ?? defaultTitle,
      lines: [...(action ? [{ label: "Acción", value: action }] : []), ...summarize(form)],
    });
  }

  function accept() {
    if (!pending) return;
    confirmed.current = true;
    const { form, submitter } = pending;
    setPending(null);
    form.requestSubmit(submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement ? submitter : undefined);
  }

  const dialog: ReactNode = pending ? (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 md:items-center md:p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-t-3xl border border-zinc-800 bg-zinc-900 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:rounded-3xl md:pb-5">
        <h2 className="text-lg font-semibold text-zinc-50">{pending.title}</h2>
        <p className="mt-1 text-sm text-zinc-400">Revisá los datos. El cambio queda registrado en el historial.</p>
        {pending.lines.length > 0 ? (
          <dl className="mt-4 max-h-[50dvh] divide-y divide-zinc-800 overflow-y-auto rounded-xl bg-zinc-950 px-3 text-sm">
            {pending.lines.map((l, i) => (
              <div key={i} className="flex justify-between gap-4 py-2">
                <dt className="text-zinc-500">{l.label}</dt>
                <dd className="text-right text-zinc-100">{l.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <div className="mt-5 flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <button
            type="button"
            onClick={() => setPending(null)}
            className="h-12 rounded-xl border border-zinc-700 px-4 text-base text-zinc-200 md:h-10 md:text-sm"
          >
            Cancelar
          </button>
          <button
            type="button"
            autoFocus
            onClick={accept}
            className="h-12 rounded-xl bg-emerald-500 px-4 text-base font-semibold text-zinc-950 md:h-10 md:text-sm"
          >
            Sí, confirmar
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return { onSubmit, dialog };
}

/** Formulario simple (server action sin estado) con doble confirmación. */
export function ConfirmForm({
  action,
  title,
  className,
  children,
}: {
  action: (formData: FormData) => void | Promise<void>;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  const { onSubmit, dialog } = useConfirmSubmit();
  return (
    <>
      <form action={action} className={className} onSubmit={(e) => onSubmit(e, title)}>
        {children}
      </form>
      {dialog}
    </>
  );
}
