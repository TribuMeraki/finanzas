"use client";

import { useActionState } from "react";
import { buttonClass, inputClass, Notice } from "@/components/ui";
import { sendMagicLink, type LoginState } from "./actions";

export function LoginForm({ error }: { error?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(sendMagicLink, { error });

  if (state.ok) {
    return (
      <Notice tone="ok">
        Te enviamos un enlace a <strong>{state.email}</strong>. Abrilo desde este mismo dispositivo para entrar.
      </Notice>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-3">
      <input
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        required
        defaultValue={state.email}
        placeholder="tu@correo.com"
        className={inputClass}
      />
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      <button className={`${buttonClass} md:w-full`} disabled={pending}>
        {pending ? "Enviando…" : "Recibir enlace de acceso"}
      </button>
    </form>
  );
}
