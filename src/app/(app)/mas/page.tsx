import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { getSession } from "@/lib/data";

const MORE_ITEMS = [
  { href: "/informes", label: "Informes y alertas" },
  { href: "/cierres", label: "Cierres mensuales" },
  { href: "/facturas", label: "Facturas y cobranza" },
  { href: "/compromisos", label: "Compromisos y vencimientos" },
  { href: "/sueldos", label: "Sueldos" },
  { href: "/rodajes", label: "Rodajes (adicional)" },
  { href: "/recurrentes", label: "Gastos recurrentes" },
  { href: "/equipamiento", label: "Equipamiento y cuotas" },
  { href: "/cuentas", label: "Cuentas" },
  { href: "/socios", label: "Socios" },
  { href: "/apertura", label: "Apertura de saldos" },
  { href: "/historial", label: "Historial y auditoría" },
  { href: "/configuracion", label: "Configuración" },
];

export default async function MorePage() {
  const { member } = await getSession();
  return (
    <>
      <PageHeader title="Más" subtitle={member?.email} />
      <Card className="divide-y divide-zinc-800/80">
        {MORE_ITEMS.map((it) => (
          <Link key={it.href} href={it.href} className="flex items-center justify-between px-4 py-4 text-zinc-100 active:bg-zinc-800">
            {it.label}
            <span className="text-zinc-600">›</span>
          </Link>
        ))}
      </Card>
      <form action="/auth/signout" method="post" className="mt-6">
        <button className="w-full rounded-xl border border-zinc-800 py-3 text-sm text-zinc-300">Cerrar sesión</button>
      </form>
    </>
  );
}
