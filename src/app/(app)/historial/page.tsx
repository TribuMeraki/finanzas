import type { Metadata } from "next";
import Link from "next/link";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getMemberNames, getPermissions, getSession } from "@/lib/data";
import { dateTime } from "@/lib/format";
import type { AuditEntry } from "@/lib/types";

export const metadata: Metadata = { title: "Historial" };

const TABLE_LABEL: Record<string, string> = {
  operations: "Movimiento",
  accounts: "Cuenta",
  partners: "Socio",
  members: "Usuario",
  invitations: "Invitación",
  categories: "Categoría",
  settings: "Configuración",
  reconciliations: "Conciliación",
  attachments: "Comprobante",
  projects: "Proyecto",
  budgets: "Presupuesto",
  invoices: "Factura",
  clients: "Cliente",
  vendors: "Proveedor",
};
const ACTION_LABEL: Record<string, string> = { insert: "alta", update: "cambio", delete: "baja" };

function summary(a: AuditEntry): string {
  const d = (a.new_data ?? a.old_data ?? {}) as Record<string, unknown>;
  if (a.table_name === "operations") {
    const head = `#${d.number} ${d.description ?? ""}`;
    if (a.action === "update" && a.old_data?.status !== a.new_data?.status) return `${head} · ${a.old_data?.status} → ${a.new_data?.status}`;
    return head;
  }
  if (a.table_name === "attachments") return String(d.file_name ?? "");
  if (a.table_name === "settings") return String(d.key ?? "");
  if (a.table_name === "invoices") return `Factura ${d.number ?? ""}`;
  if (a.table_name === "budgets") return `Versión ${d.version ?? ""} · ${d.status ?? ""}`;
  if (a.table_name === "reconciliations") return `Saldo banco ${d.bank_balance} al ${d.as_of}`;
  return String(d.name ?? d.email ?? a.record_id ?? "");
}

function link(a: AuditEntry): string | null {
  if (a.table_name === "operations") return `/movimientos/${a.record_id}`;
  if (a.table_name === "projects") return `/proyectos/${a.record_id}`;
  if (a.table_name === "invoices") return `/facturas/${a.record_id}`;
  if (a.table_name === "budgets") {
    const d = (a.new_data ?? a.old_data ?? {}) as Record<string, string>;
    return d.project_id ? `/proyectos/${d.project_id}?tab=presupuesto` : null;
  }
  if (a.table_name === "attachments" || a.table_name === "reconciliations") {
    const d = (a.new_data ?? a.old_data ?? {}) as Record<string, string>;
    if (d.operation_id) return `/movimientos/${d.operation_id}`;
    if (d.account_id) return `/cuentas/${d.account_id}`;
  }
  if (a.table_name === "accounts") return `/cuentas/${a.record_id}`;
  return null;
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ tabla?: string }> }) {
  const { tabla } = await searchParams;
  const perms = await getPermissions();
  if (!perms.can("ver_auditoria")) {
    return (
      <>
        <PageHeader title="Historial" />
        <Card>
          <EmptyState>No tenés permiso para ver el historial de auditoría.</EmptyState>
        </Card>
      </>
    );
  }
  const { supabase } = await getSession();
  let q = supabase.from("audit_log").select("*").order("at", { ascending: false }).limit(200);
  if (tabla && tabla in TABLE_LABEL) q = q.eq("table_name", tabla);
  const [{ data }, names] = await Promise.all([q, getMemberNames()]);
  const rows = (data ?? []) as AuditEntry[];

  return (
    <>
      <PageHeader title="Historial" subtitle="Todo cambio queda registrado; nada se borra en silencio" />
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {[["", "Todo"], ...Object.entries(TABLE_LABEL)].map(([k, v]) => (
          <Link
            key={k}
            href={k ? `/historial?tabla=${k}` : "/historial"}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs ${
              (tabla ?? "") === k ? "border-emerald-500 text-emerald-300" : "border-zinc-800 text-zinc-400"
            }`}
          >
            {v}
          </Link>
        ))}
      </div>
      <Card>
        {rows.length === 0 ? (
          <EmptyState>Sin registros.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-800/80">
            {rows.map((a) => {
              const href = link(a);
              const body = (
                <div className="px-4 py-3">
                  <p className="truncate text-sm text-zinc-200">
                    <span className="text-zinc-500">
                      {TABLE_LABEL[a.table_name] ?? a.table_name} · {ACTION_LABEL[a.action] ?? a.action}:
                    </span>{" "}
                    {summary(a)}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    {names[a.actor ?? ""] ?? "sistema"} · {dateTime(a.at)}
                  </p>
                </div>
              );
              return <li key={a.id}>{href ? <Link href={href} className="block hover:bg-zinc-800/40">{body}</Link> : body}</li>;
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
