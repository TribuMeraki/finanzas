import { ActionForm } from "@/components/action-form";
import { inputClass, Label } from "@/components/ui";
import { payObligation } from "@/app/(app)/compromisos/actions";
import type { Account, Currency, Partner } from "@/lib/types";

const fmt2 = (n: number) => n.toFixed(2).replace(".", ",");

/**
 * Pago (total, parcial o adelanto) de un compromiso. Si el compromiso todavía
 * no existe (sueldo sin abrir) se manda socio + período.
 */
export function PaymentForm({
  obligationId,
  salary,
  currency,
  suggested,
  accounts,
  partners,
  defaultAccountId,
  allowPocket,
  allowAdvance,
  forceAdvance = false,
  estimated = false,
  today,
  minDate,
  idPrefix = "pay",
  submitLabel = "Registrar pago",
}: {
  obligationId?: string | null;
  salary?: { partnerId: string; period: string };
  currency: Currency;
  suggested: number | null;
  accounts: Account[];
  partners: Partner[];
  defaultAccountId: string | null;
  allowPocket: boolean;
  allowAdvance: boolean;
  forceAdvance?: boolean;
  estimated?: boolean;
  today: string;
  minDate: string;
  idPrefix?: string;
  submitLabel?: string;
}) {
  const options = accounts.filter((a) => a.active && a.currency === currency);
  const partnerName = new Map(partners.map((p) => [p.id, p.name]));
  if (options.length === 0 && !allowPocket) {
    return <p className="text-sm text-zinc-400">No hay cuentas activas en {currency}. Creala en Configuración.</p>;
  }
  const def = defaultAccountId && options.some((a) => a.id === defaultAccountId) ? `acc:${defaultAccountId}` : "";
  return (
    <ActionForm
      action={payObligation}
      submitLabel={submitLabel}
      confirmMessage={forceAdvance ? "¿Registrar el adelanto?" : "¿Registrar el pago?"}
      resetOnSuccess
    >
      {obligationId ? <input type="hidden" name="obligation_id" value={obligationId} /> : null}
      {salary ? (
        <>
          <input type="hidden" name="partner_id" value={salary.partnerId} />
          <input type="hidden" name="period" value={salary.period} />
        </>
      ) : null}
      <input type="hidden" name="currency" value={currency} />
      <div>
        <Label htmlFor={`${idPrefix}_amount`}>Importe pagado ({currency})</Label>
        <input
          id={`${idPrefix}_amount`}
          name="amount"
          required
          inputMode="decimal"
          autoComplete="off"
          defaultValue={suggested && suggested > 0 ? fmt2(suggested) : ""}
          className={`${inputClass} text-xl font-semibold tabular-nums`}
        />
        <p className="mt-1 text-xs text-zinc-500">
          {estimated
            ? "El importe es estimado: corregilo con lo que realmente se pagó. Ese pasa a ser el importe final."
            : "Si es un pago parcial, cambiá el importe: el resto queda pendiente."}
        </p>
      </div>
      <div>
        <Label htmlFor={`${idPrefix}_source`}>¿Desde dónde se pagó?</Label>
        <select id={`${idPrefix}_source`} name="source" required defaultValue={def} className={inputClass}>
          <option value="">Elegí una cuenta</option>
          {options.map((a) => (
            <option key={a.id} value={`acc:${a.id}`}>
              {a.name} · {a.currency}
              {a.partner_id ? ` (${partnerName.get(a.partner_id)})` : ""}
            </option>
          ))}
          {allowPocket
            ? partners
                .filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={`pocket:${p.id}`}>
                    {p.name} lo pagó con dinero propio
                  </option>
                ))
            : null}
        </select>
        {allowPocket ? (
          <p className="mt-1 text-xs text-zinc-500">Si lo pagó un socio de su bolsillo, queda como reintegro pendiente para ese socio.</p>
        ) : null}
      </div>
      <div>
        <Label htmlFor={`${idPrefix}_date`}>Fecha del pago</Label>
        <input id={`${idPrefix}_date`} name="date" type="date" required defaultValue={today} min={minDate} className={inputClass} />
      </div>
      {allowAdvance ? (
        forceAdvance ? (
          <p className="text-xs text-zinc-500">Todavía no hay sueldo acordado para este mes: el pago queda como adelanto.</p>
        ) : (
          <label className="flex items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" name="is_advance" className="h-4 w-4 accent-emerald-500" /> Es un adelanto
          </label>
        )
      ) : null}
      <div>
        <Label htmlFor={`${idPrefix}_desc`}>Detalle (opcional)</Label>
        <input id={`${idPrefix}_desc`} name="description" maxLength={300} className={inputClass} />
      </div>
    </ActionForm>
  );
}
