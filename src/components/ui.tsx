import Link from "next/link";
import type { ReactNode } from "react";
import { money, toNumber } from "@/lib/format";

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <header className="mb-5 flex items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold tracking-tight text-zinc-50 md:text-2xl">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-zinc-400">{subtitle}</p> : null}
      </div>
      {action}
    </header>
  );
}

export function Card({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return <section id={id} className={`rounded-2xl border border-zinc-800/80 bg-zinc-900/60 ${className}`}>{children}</section>;
}

export function CardTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-4 pt-4 pb-2">
      <h2 className="text-xs font-medium uppercase tracking-wider text-zinc-400">{children}</h2>
      {action}
    </div>
  );
}

export function Amount({
  value,
  signed = false,
  className = "",
  currency = "ARS",
}: {
  value: string | number | null | undefined;
  signed?: boolean;
  className?: string;
  currency?: string;
}) {
  const n = toNumber(value);
  const color = !signed ? "" : n > 0 ? "text-emerald-400" : n < 0 ? "text-rose-400" : "text-zinc-400";
  return (
    <span className={`tabular-nums whitespace-nowrap ${color} ${className}`}>
      {signed && n > 0 ? "+" : ""}
      {money(n, currency)}
    </span>
  );
}

const STATUS_STYLE: Record<string, string> = {
  borrador: "bg-zinc-800 text-zinc-300",
  pendiente: "bg-amber-500/15 text-amber-300",
  confirmado: "bg-emerald-500/10 text-emerald-300",
  anulado: "bg-rose-500/10 text-rose-300 line-through",
};

export function StatusBadge({ status, label }: { status: string; label: string }) {
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[status] ?? ""}`}>{label}</span>;
}

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center text-sm text-zinc-400">
      <p>{children}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ButtonLink({ href, children, variant = "primary" }: { href: string; children: ReactNode; variant?: "primary" | "ghost" }) {
  const styles =
    variant === "primary"
      ? "bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
      : "border border-zinc-700 text-zinc-200 hover:bg-zinc-800";
  return (
    <Link href={href} className={`inline-flex h-10 items-center justify-center rounded-xl px-4 text-sm font-medium ${styles}`}>
      {children}
    </Link>
  );
}

export const inputClass =
  "block w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-3 text-base text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none md:py-2.5 md:text-sm";

export const buttonClass =
  "inline-flex h-12 w-full items-center justify-center rounded-xl bg-emerald-500 px-4 text-base font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 md:h-10 md:w-auto md:text-sm";

export const secondaryButtonClass =
  "inline-flex h-12 w-full items-center justify-center rounded-xl border border-zinc-700 px-4 text-base font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50 md:h-10 md:w-auto md:text-sm";

export function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-sm text-zinc-300">
      {children}
    </label>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error" | "ok"; children: ReactNode }) {
  const styles = {
    info: "border-zinc-700 bg-zinc-900 text-zinc-300",
    warn: "border-amber-500/30 bg-amber-500/10 text-amber-200",
    error: "border-rose-500/30 bg-rose-500/10 text-rose-200",
    ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
  }[tone];
  return <div className={`rounded-xl border px-3 py-2.5 text-sm ${styles}`}>{children}</div>;
}
