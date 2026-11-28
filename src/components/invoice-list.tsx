import Link from "next/link";
import { date, toNumber } from "@/lib/format";
import { INVOICE_STATE_LABEL, INVOICE_STATE_STYLE } from "@/lib/projects";
import type { InvoiceView } from "@/lib/types";
import { Amount } from "./ui";

export function InvoiceList({ invoices, showProject = false }: { invoices: InvoiceView[]; showProject?: boolean }) {
  return (
    <ul className="divide-y divide-zinc-800/80">
      {invoices.map((i) => (
        <li key={i.id}>
          <Link href={`/facturas/${i.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-zinc-800/40 active:bg-zinc-800/60">
            <div className="min-w-0 flex-1">
              <p className={`truncate text-sm ${i.voided ? "text-zinc-500" : "text-zinc-100"}`}>
                {i.number}
                {i.concept ? <span className="text-zinc-500"> · {i.concept}</span> : null}
              </p>
              <p className="mt-0.5 truncate text-xs text-zinc-500">
                {showProject ? `${i.project_name} · ${i.client_name} · ` : ""}
                {i.issuer_name} · {date(i.issue_date)}
                {i.due_date ? ` · vence ${date(i.due_date)}` : ""}
              </p>
              {i.days_overdue ? (
                <p className={`mt-0.5 text-xs ${i.days_overdue > 30 ? "text-rose-300" : "text-amber-300/80"}`}>
                  {i.days_overdue} día(s) de atraso{i.due_date ? "" : " desde la emisión"}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <Amount value={i.amount} currency={i.currency} className={`text-sm font-medium ${i.voided ? "opacity-50" : ""}`} />
              {toNumber(i.outstanding) > 0 && toNumber(i.collected) > 0 ? (
                <span className="text-[11px] text-zinc-400">
                  falta <Amount value={i.outstanding} currency={i.currency} />
                </span>
              ) : null}
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${INVOICE_STATE_STYLE[i.state]}`}>{INVOICE_STATE_LABEL[i.state]}</span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

