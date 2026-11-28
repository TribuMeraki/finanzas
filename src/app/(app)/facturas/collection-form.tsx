import { ActionForm } from "@/components/action-form";
import { inputClass, Label } from "@/components/ui";
import type { Account, Currency, Partner } from "@/lib/types";
import { registerCollection } from "../proyectos/actions";

const fmt2 = (n: number) => n.toFixed(2).replace(".", ",");

/** Registro de un cobro (total o parcial) de una factura. */
export function CollectionForm({
  invoiceId,
  currency,
  outstanding,
  accounts,
  partners,
  defaultAccountId,
  today,
  minDate,
}: {
  invoiceId: string;
  currency: Currency;
  outstanding: number;
  accounts: Account[];
  partners: Partner[];
  defaultAccountId: string | null;
  today: string;
  minDate: string;
}) {
  const options = accounts.filter((a) => a.active && a.currency === currency);
  const partnerName = new Map(partners.map((p) => [p.id, p.name]));
  if (options.length === 0) {
    return <p className="text-sm text-zinc-400">No hay cuentas activas en {currency} para recibir este cobro. Creala en Configuración.</p>;
  }
  return (
    <ActionForm action={registerCollection} submitLabel="Registrar cobro" confirmMessage="¿Registrar el cobro?" resetOnSuccess>
      <input type="hidden" name="invoice_id" value={invoiceId} />
      <div>
        <Label htmlFor="col_amount">Importe recibido ({currency})</Label>
        <input id="col_amount" name="amount" required inputMode="decimal" autoComplete="off" defaultValue={fmt2(outstanding)} className={`${inputClass} text-xl font-semibold tabular-nums`} />
        <p className="mt-1 text-xs text-zinc-500">Si es un cobro parcial, cambiá el importe. El resto queda pendiente.</p>
      </div>
      <div>
        <Label htmlFor="col_account">¿En qué cuenta entró?</Label>
        <select id="col_account" name="to_account_id" required defaultValue={defaultAccountId && options.some((a) => a.id === defaultAccountId) ? defaultAccountId : ""} className={inputClass}>
          <option value="">Elegí una cuenta</option>
          {options.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.currency}
              {a.partner_id ? ` (${partnerName.get(a.partner_id)})` : ""}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="col_date">Fecha efectiva</Label>
        <input id="col_date" name="date" type="date" required defaultValue={today < minDate ? minDate : today} min={minDate} className={inputClass} />
      </div>
      <div>
        <Label htmlFor="col_desc">Descripción (opcional)</Label>
        <input id="col_desc" name="description" maxLength={300} className={inputClass} placeholder="Ej.: Transferencia del cliente" />
      </div>
    </ActionForm>
  );
}
