import { BottomNav, Sidebar } from "@/components/nav";
import Link from "next/link";
import { getSession } from "@/lib/data";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, user, member } = await getSession();

  if (!member || !member.active) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-6 text-center">
        <h1 className="text-xl font-semibold">Sin acceso</h1>
        <p className="text-sm text-zinc-400">
          La cuenta {user.email} no está habilitada en Meraki Finanzas. Pedile a un administrador que te invite.
        </p>
        <form action="/auth/signout" method="post">
          <button className="text-sm text-emerald-400">Cerrar sesión</button>
        </form>
      </main>
    );
  }

  // Socio vinculado al usuario: define "mis cuentas", el emisor de facturas y quién paga o cobra por defecto.
  const partnerName = member.partner_id
    ? ((await supabase.from("partners").select("name").eq("id", member.partner_id).maybeSingle()).data?.name as string | undefined)
    : undefined;

  return (
    <div className="flex min-h-dvh">
      <Sidebar who={`${partnerName ?? member.email}${member.role === "admin" ? " · admin" : ""}`} />
      <main className="min-w-0 flex-1 px-4 pt-5 pb-28 md:px-8 md:pt-8 md:pb-10">
        <div className="mx-auto max-w-5xl">
          {!member.partner_id ? (
            <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-200">
              Tu usuario no está vinculado a ningún socio, así que la app no sabe cuáles son tus cuentas ni a nombre de quién
              cargás.{" "}
              {member.role === "admin" ? (
                <Link href="/configuracion#usuarios" className="font-medium underline">
                  Elegí tu socio en Configuración → Usuarios
                </Link>
              ) : (
                "Pedile a un administrador que te vincule."
              )}
            </div>
          ) : null}
          {children}
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
