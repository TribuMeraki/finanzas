import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Ingresar" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6">
      <div className="mb-8">
        <p className="text-2xl font-semibold tracking-tight text-zinc-50">Meraki</p>
        <p className="text-sm text-zinc-400">Finanzas internas</p>
      </div>
      <LoginForm error={error ? "El enlace venció o no es válido. Pedí uno nuevo." : undefined} />
      <p className="mt-6 text-xs text-zinc-500">Sólo pueden ingresar los socios invitados.</p>
    </main>
  );
}
