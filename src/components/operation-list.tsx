import Link from "next/link";
import { date } from "@/lib/format";
import { cashDirection, KIND_LABEL, STATUS_LABEL } from "@/lib/operations";
import type { Account, Operation, Partner } from "@/lib/types";
import { Amount, StatusBadge } from "./ui";

export function describeFlow(op: Operation, accounts: Map<string, Account>, partners: Map<string, Partner>): string {
  const acc = (id: string | null) => (id ? accounts.get(id)?.name ?? "—" : null);
  const partner = op.partner_id ? partners.get(op.partner_id)?.name : null;
  const from = acc(op.from_account_id);
  const to = acc(op.to_account_id);
  switch (op.kind) {
    case "transferencia":
    case "cambio_moneda":
      return `${from} → ${to}`;
    case "gasto_bolsillo":
      return `Pagó ${partner} de su bolsillo`;
    case "reintegro":
    case "devolucion_prestamo":
      return `${from} → ${partner}`;
    case "aporte":
    case "prestamo_recibido":
      return `${partner} → ${to}`;
    case "factura":
      return `Emitió ${partner} · no mueve caja`;
    case "cobro":
      return `${op.counterparty ?? "Cliente"} → ${to}`;
    case "remuneracion":
      return `Meraki le debe a ${partner} · no mueve caja`;
    case "pago_remuneracion":
      return `${from} → ${partner}${op.is_advance ? " (adelanto)" : ""}`;
    default:
      return from && to ? `${from} → ${to}` : (to ?? from ?? "");
  }
}

export function OperationList({
  operations,
  accounts,
  partners,
}: {
  operations: Operation[];
  accounts: Account[];
  partners: Partner[];
}) {
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const partnerMap = new Map(partners.map((p) => [p.id, p]));
  return (
    <ul className="divide-y divide-zinc-800/80">
      {operations.map((op) => {
        const dir = cashDirection(op.kind, op.from_account_id, op.to_account_id);
        const muted = op.status === "anulado" || op.status === "borrador";
        return (
          <li key={op.id}>
            <Link href={`/movimientos/${op.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-zinc-800/40 active:bg-zinc-800/60">
              <div className="min-w-0 flex-1">
                <p className={`truncate text-sm ${muted ? "text-zinc-500" : "text-zinc-100"}`}>{op.description}</p>
                <p className="mt-0.5 truncate text-xs text-zinc-500">
                  {date(op.effective_date)} · {KIND_LABEL[op.kind]} · {describeFlow(op, accMap, partnerMap)}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Amount
                  value={
                    // En un cobro entra a la caja el neto (bruto − lo que descontó el banco).
                    (dir === 0 ? 1 : dir) *
                    (op.kind === "cobro" ? Number(op.amount) - Number(op.fee_amount ?? 0) : Number(op.amount))
                  }
                  signed={dir !== 0}
                  currency={op.currency}
                  className={`text-sm font-medium ${muted ? "opacity-50" : ""}`}
                />
                {op.amount_to && op.currency_to ? (
                  <Amount value={op.amount_to} currency={op.currency_to} className={`text-xs text-zinc-400 ${muted ? "opacity-50" : ""}`} />
                ) : null}
                {op.status !== "confirmado" ? <StatusBadge status={op.status} label={STATUS_LABEL[op.status]} /> : null}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
