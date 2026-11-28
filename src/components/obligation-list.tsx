import Link from "next/link";
import { OBLIGATION_KIND_SINGULAR, OBLIGATION_STATE_LABEL, OBLIGATION_STATE_STYLE } from "@/lib/commitments";
import { date, toNumber } from "@/lib/format";
import type { ObligationView } from "@/lib/types";
import { Amount } from "./ui";

export function ObligationBadge({ state }: { state: ObligationView["state"] }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${OBLIGATION_STATE_STYLE[state]}`}>
      {OBLIGATION_STATE_LABEL[state]}
    </span>
  );
}

/** Lista de compromisos: descripción, vencimiento y lo pendiente. */
export function ObligationList({ items, showKind = true }: { items: ObligationView[]; showKind?: boolean }) {
  return (
    <ul className="divide-y divide-zinc-800/80">
      {items.map((o) => {
        const muted = o.state === "anulado" || o.state === "pagado";
        const extra = [
          showKind ? OBLIGATION_KIND_SINGULAR[o.kind] : null,
          o.due_date ? `vence ${date(o.due_date)}` : null,
          o.vendor_name ?? (o.kind !== "sueldo" ? o.partner_name : null),
          o.project_name,
        ].filter(Boolean);
        return (
          <li key={o.id}>
            <Link href={`/compromisos/${o.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-zinc-800/40 active:bg-zinc-800/60">
              <div className="min-w-0 flex-1">
                <p className={`truncate text-sm ${muted ? "text-zinc-500" : "text-zinc-100"}`}>
                  {o.description}
                  {o.estimated ? <span className="ml-1 text-xs text-zinc-500">(estimado)</span> : null}
                </p>
                <p className="mt-0.5 truncate text-xs text-zinc-500">{extra.join(" · ")}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {o.amount === null ? (
                  <span className="text-xs text-zinc-400">
                    {toNumber(o.advances) > 0 ? (
                      <>
                        adelantos <Amount value={o.advances} currency={o.currency} />
                      </>
                    ) : (
                      "sin importe"
                    )}
                  </span>
                ) : (
                  <Amount
                    value={o.state === "pagado" || o.state === "anulado" ? o.amount : o.pending}
                    currency={o.currency}
                    className={`text-sm font-medium ${muted ? "text-zinc-500" : ""}`}
                  />
                )}
                <ObligationBadge state={o.state} />
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
