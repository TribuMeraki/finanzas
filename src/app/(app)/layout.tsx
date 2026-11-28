import { BottomNav, Sidebar } from "@/components/nav";
import { getSession } from "@/lib/data";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, member } = await getSession();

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

  return (
    <div className="flex min-h-dvh">
      <Sidebar who={`${member.email}${member.role === "admin" ? " · admin" : ""}`} />
      <main className="min-w-0 flex-1 px-4 pt-5 pb-28 md:px-8 md:pt-8 md:pb-10">
        <div className="mx-auto max-w-5xl">{children}</div>
      </main>
      <BottomNav />
    </div>
  );
}
