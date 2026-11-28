"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

type Item = { href: string; label: string; icon: ReactNode };

const I = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  bank: <path d="M3 10h18M5 10v8m4-8v8m6-8v8m4-8v8M3 21h18M12 3l9 5H3z" />,
  users: <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8m13 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />,
  flag: <path d="M4 22V4m0 0h13l-2 4 2 4H4" />,
  clock: <path d="M12 7v5l3 3m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0" />,
  gear: <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6m7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14.5 3h-4l-.4 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" />,
  plus: <path d="M12 5v14M5 12h14" />,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  receipt: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" />,
};

function Icon({ d, className = "h-5 w-5" }: { d: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {d}
    </svg>
  );
}

const MAIN: Item[] = [
  { href: "/", label: "Inicio", icon: I.home },
  { href: "/proyectos", label: "Proyectos", icon: I.folder },
  { href: "/movimientos", label: "Movimientos", icon: I.list },
  { href: "/facturas", label: "Facturas", icon: I.receipt },
  { href: "/cuentas", label: "Cuentas", icon: I.bank },
  { href: "/socios", label: "Socios", icon: I.users },
];
const SECONDARY: Item[] = [
  { href: "/apertura", label: "Apertura", icon: I.flag },
  { href: "/historial", label: "Historial", icon: I.clock },
  { href: "/configuracion", label: "Configuración", icon: I.gear },
];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function Sidebar({ who }: { who: string }) {
  const pathname = usePathname();
  const link = (it: Item) => (
    <Link
      key={it.href}
      href={it.href}
      className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm ${
        isActive(pathname, it.href) ? "bg-zinc-800 text-zinc-50" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
      }`}
    >
      <Icon d={it.icon} />
      {it.label}
    </Link>
  );
  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-zinc-900 px-3 py-5 md:flex">
      <div className="mb-6 px-3">
        <p className="text-lg font-semibold tracking-tight text-zinc-50">Meraki</p>
        <p className="text-xs text-zinc-500">Finanzas</p>
      </div>
      <Link
        href="/movimientos/nuevo"
        className="mb-5 flex h-10 items-center justify-center gap-2 rounded-xl bg-emerald-500 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"
      >
        <Icon d={I.plus} className="h-4 w-4" /> Registrar movimiento
      </Link>
      <nav className="flex flex-col gap-1">{MAIN.map(link)}</nav>
      <div className="my-4 border-t border-zinc-900" />
      <nav className="flex flex-col gap-1">{SECONDARY.map(link)}</nav>
      <div className="mt-auto px-3 text-xs text-zinc-500">
        <p className="truncate">{who}</p>
        <form action="/auth/signout" method="post">
          <button className="mt-1 text-zinc-400 hover:text-zinc-100">Cerrar sesión</button>
        </form>
      </div>
    </aside>
  );
}

export function BottomNav() {
  const pathname = usePathname();
  const tab = (it: Item) => (
    <Link
      key={it.href}
      href={it.href}
      className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] ${
        isActive(pathname, it.href) ? "text-zinc-50" : "text-zinc-500"
      }`}
    >
      <Icon d={it.icon} />
      {it.label}
    </Link>
  );
  const moreActive =
    SECONDARY.some((s) => isActive(pathname, s.href)) ||
    ["/socios", "/cuentas", "/facturas"].some((h) => pathname.startsWith(h)) ||
    pathname === "/mas";
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-900 bg-zinc-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      <div className="mx-auto flex max-w-md items-end">
        {tab(MAIN[0])}
        {tab(MAIN[1])}
        <div className="flex flex-1 justify-center">
          <Link
            href="/movimientos/nuevo"
            aria-label="Registrar movimiento"
            className="-mt-5 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-zinc-950 shadow-lg shadow-emerald-500/20 active:scale-95"
          >
            <Icon d={I.plus} className="h-7 w-7" />
          </Link>
        </div>
        {tab(MAIN[2])}
        <Link
          href="/mas"
          className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] ${moreActive ? "text-zinc-50" : "text-zinc-500"}`}
        >
          <Icon d={I.more} />
          Más
        </Link>
      </div>
    </nav>
  );
}

