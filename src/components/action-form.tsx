"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { useConfirmSubmit } from "./confirm";
import { buttonClass, Notice } from "./ui";

type State = { error?: string; ok?: string };

export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel = "Guardando…",
  className = "flex flex-col gap-4",
  resetOnSuccess = false,
  confirmMessage,
}: {
  action: (prev: State, formData: FormData) => Promise<State>;
  children: ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  className?: string;
  resetOnSuccess?: boolean;
  /** Título del diálogo de confirmación. Todos los formularios piden confirmar. */
  confirmMessage?: string;
}) {
  const [state, formAction, pending] = useActionState<State, FormData>(action, {});
  const ref = useRef<HTMLFormElement>(null);
  const { onSubmit, dialog } = useConfirmSubmit();

  useEffect(() => {
    if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <form
      ref={ref}
      action={formAction}
      className={className}
      onSubmit={(e) => onSubmit(e, confirmMessage)}
    >
      {children}
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      {state.ok ? <Notice tone="ok">{state.ok}</Notice> : null}
      <div>
        <button className={buttonClass} disabled={pending}>
          {pending ? pendingLabel : submitLabel}
        </button>
      </div>
      {dialog}
    </form>
  );
}
