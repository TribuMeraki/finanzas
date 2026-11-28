import { ActionForm } from "@/components/action-form";
import { inputClass, Label } from "@/components/ui";
import type { Account, Category, Currency, Partner } from "@/lib/types";
import { registerCollection } from "../proyectos/actions";

const fmt2 = (n: number) => n.toFixed(2).replace(".", ",");

/** Registro de un cobro (total o parcial) de una factura. */
export function CollectionForm({
  invoiceId,
  currency,
  outstanding,
  accounts,
  partners,
  categories,
  defaultAccountId,
  today,
  minDate,
}: {
  invoiceId: string;
  currency: Currency;
  outstanding: number;
  accounts: Account[];
  partners: Partner[];
  categories: Category[];
  defaultAccountId: string | null;
  today: string;
  minDate: string;
}) {
  const options = accounts.filter((a) => a.active && a.currency === currency);
  const partnerName = new Map(partners.map((p) => [p.id, p.name]));
  const feeCats = categories.filter((c) => c.active && c.kind === "gasto");
  const defaultFeeCat = feeCats.find((c) => c.name === "Impuestos bancarios")?.id ?? feeCats[0]?.id;
  if (options.length === 0) {
    return <p className="text-sm text-zinc-400">No hay cuentas activas en {currency} para recibir este cobro. Creala en Configuración.</p>;
  }
  return (
    <ActionForm action={registerCollection} submitLabel="Registrar cobro" confirmMessage="¿Registrar el cobro?" resetOnSuccess>
      <input type="hidden" name="invoice_id" value={invoiceId} />
      <div>
        <Label htmlFor="col_amount">Importe recibido ({currency})</Label>
        <input id="col_amount" name="amount" required inputMode="decimal" autoComplete="off" defaultValue={fmt2(outstanding)} className={`${inputClass} text-xl font-semibold tabular-nums`} />
        <p className="mt-1 text-xs text-zinc-500">
          Lo que pagó el cliente por esta factura (bruto). Si es un cobro parcial, cambiá el importe: el resto queda pendiente.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="col_fee">Descontado por el banco</Label>
          <input id="col_fee" name="bank_fee" inputMode="decimal" autoComplete="off" placeholder="0,00" className={`${inputClass} tabular-nums`} />
        </div>
        <div>
          <Label htmlFor="col_fee_cat">Como gasto de</Label>
          <select id="col_fee_cat" name="fee_category_id" defaultValue={defaultFeeCat} className={inputClass}>
            {feeCats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <p className="col-span-2 -mt-1 text-xs text-zinc-500">
          Si el banco retuvo impuestos al acreditar, cargalo acá: la factura queda saldada por el importe completo, a la cuenta
          entra el neto y la diferencia queda registrada como gasto.
        </p>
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
