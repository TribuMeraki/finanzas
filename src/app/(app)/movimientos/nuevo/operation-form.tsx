"use client";

import { useActionState, useMemo, useState } from "react";
import { useConfirmSubmit } from "@/components/confirm";
import { buttonClass, inputClass, Label, Notice, secondaryButtonClass } from "@/components/ui";
import { money, parseAmount, rate } from "@/lib/format";
import type { Field, Shortcut } from "@/lib/operations";
import type { Account, Category, Partner } from "@/lib/types";
import { createOperation, type FormState } from "../../actions";

const DEFAULT_LABELS: Record<Field, string> = {
  from: "Cuenta de origen",
  to: "Cuenta de destino",
  partner: "Socio",
  category: "Categoría",
  counterparty: "Contraparte",
  currency: "Moneda",
  fee: "Comisión cobrada",
  amount_to: "Importe recibido",
  project: "Proyecto (opcional)",
};

const num = (v: string) => {
  const p = parseAmount(v);
  return p === null ? null : Number(p);
};
const fmt2 = (n: number) => n.toFixed(2).replace(".", ",");

export function OperationForm({
  shortcut,
  accounts,
  partners,
  categories,
  today,
  minDate,
  defaultPartnerId,
  lastRate,
  projects = [],
  defaultProjectId = null,
  vendors = [],
}: {
  shortcut: Shortcut;
  accounts: Account[];
  partners: Partner[];
  categories: Category[];
  today: string;
  minDate: string;
  defaultPartnerId: string | null;
  lastRate: string | null;
  projects?: { id: string; name: string; currency: string }[];
  defaultProjectId?: string | null;
  vendors?: string[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createOperation, {});
  const { onSubmit, dialog } = useConfirmSubmit();
  const label = (f: Field) => shortcut.labels?.[f] ?? DEFAULT_LABELS[f];
  const has = (f: Field) => shortcut.fields.includes(f);
  const isExchange = shortcut.kind === "cambio_moneda";
  const cats = categories.filter((c) => c.active && c.kind === shortcut.categoryKind);
  const defaultCat = cats.find((c) => c.name === shortcut.defaultCategory)?.id ?? cats[0]?.id;
  const activeAccounts = accounts.filter((a) => a.active);
  const partnerName = new Map(partners.map((p) => [p.id, p.name]));
  const accById = new Map(activeAccounts.map((a) => [a.id, a]));

  const ownArs = activeAccounts.find((a) => a.partner_id === defaultPartnerId && a.currency === "ARS")?.id;
  const firstUsd = activeAccounts.find((a) => a.currency === "USD")?.id;
  const [fromId, setFromId] = useState<string>(isExchange ? firstUsd ?? "" : shortcut.kind === "transferencia" ? "" : ownArs ?? "");
  const [toId, setToId] = useState<string>(isExchange ? activeAccounts.find((a) => a.currency === "ARS")?.id ?? "" : shortcut.kind === "transferencia" ? "" : ownArs ?? "");
  const [amount, setAmount] = useState("");
  const [amountTo, setAmountTo] = useState("");
  const [fee, setFee] = useState("");
  const [feeTouched, setFeeTouched] = useState(false);
  const [currency, setCurrency] = useState<"ARS" | "USD">("ARS");

  const from = accById.get(fromId);
  const to = accById.get(toId);
  const opCurrency = has("currency") ? currency : (from?.currency ?? to?.currency ?? "ARS");

  // Comisión sugerida a partir del % configurado en la cuenta de origen (editable).
  const suggestedFee = useMemo(() => {
    const a = num(amount);
    const pct = from?.fee_pct != null ? Number(from.fee_pct) : null;
    if (a === null || pct === null || pct === 0) return null;
    return Math.round(a * pct) / 100;
  }, [amount, from]);
  const feeValue = feeTouched ? fee : suggestedFee !== null ? fmt2(suggestedFee) : "";

  const a = num(amount) ?? 0;
  const f = num(feeValue) ?? 0;
  const at = num(amountTo) ?? 0;

  // Estimador: ¿cuántos USD hay que convertir para cubrir X pesos?
  const [need, setNeed] = useState("");
  const [tc, setTc] = useState(lastRate ? fmt2(Number(lastRate)) : "");
  const est = useMemo(() => {
    const n = num(need);
    const r = num(tc);
    if (!n || !r) return null;
    const usd = Math.ceil((n / r) * 100) / 100;
    const pct = from?.fee_pct != null ? Number(from.fee_pct) : 0;
    const feeUsd = Math.round(usd * pct) / 100;
    return { usd, feeUsd, total: usd + feeUsd, pct, ars: Math.round(usd * r * 100) / 100 };
  }, [need, tc, from]);

  const accountOptions = (filter: (a: Account) => boolean) =>
    activeAccounts.filter(filter).map((a) => (
      <option key={a.id} value={a.id}>
        {a.name} · {a.currency}
        {a.partner_id ? ` (${partnerName.get(a.partner_id)})` : ""}
      </option>
    ));

  return (
    <form action={action} className="flex flex-col gap-4" onSubmit={(e) => onSubmit(e, `¿Registrar: ${shortcut.title.toLowerCase()}?`)}>
      <input type="hidden" name="kind" value={shortcut.kind} />
      <input type="hidden" name="currency" value={opCurrency} />

      {isExchange ? (
        <details data-confirm-skip className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3" open>
          <summary className="cursor-pointer text-sm text-zinc-300">¿Cuántos dólares hay que cambiar?</summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="need">Pesos que faltan</Label>
              <input id="need" inputMode="decimal" value={need} onChange={(e) => setNeed(e.target.value)} placeholder="0,00" className={inputClass} />
            </div>
            <div>
              <Label htmlFor="tc">Tipo de cambio</Label>
              <input id="tc" inputMode="decimal" value={tc} onChange={(e) => setTc(e.target.value)} placeholder="ARS por USD" className={inputClass} />
            </div>
          </div>
          {est ? (
            <div className="mt-3 text-sm text-zinc-300">
              <p>
                Convertir <strong>{money(est.usd, "USD")}</strong>
                {est.pct ? (
                  <>
                    {" "}+ comisión {rate(est.pct)}% ({money(est.feeUsd, "USD")}) = salen <strong>{money(est.total, "USD")}</strong>
                  </>
                ) : (
                  <span className="text-zinc-500"> (la cuenta no tiene % de comisión configurado)</span>
                )}
                . Recibirías ≈ {money(est.ars)}.
              </p>
              <button
                type="button"
                className="mt-2 text-emerald-400"
                onClick={() => {
                  setAmount(fmt2(est.usd));
                  setAmountTo(fmt2(est.ars));
                  setFeeTouched(false);
                }}
              >
                Usar estos valores ›
              </button>
            </div>
          ) : (
            <p className="mt-2 text-xs text-zinc-500">Ingresá el faltante y el tipo de cambio que te ofrecen hoy. Es sólo una estimación.</p>
          )}
        </details>
      ) : null}

      <div>
        <Label htmlFor="amount">
          {isExchange ? "Dólares convertidos" : shortcut.kind === "transferencia" ? "Importe que llega" : "Importe"} ({opCurrency})
        </Label>
        <input
          id="amount"
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          required
          autoFocus={!isExchange}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0,00"
          className={`${inputClass} text-2xl font-semibold tabular-nums md:text-xl`}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {has("partner") ? (
          <div>
            <Label htmlFor="partner_id">{label("partner")}</Label>
            <select id="partner_id" name="partner_id" required defaultValue={defaultPartnerId ?? undefined} className={inputClass}>
              <option value="">Elegí un socio</option>
              {partners
                .filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </div>
        ) : null}
        {has("currency") ? (
          <div>
            <Label htmlFor="currency_sel">{label("currency")}</Label>
            <select id="currency_sel" value={currency} onChange={(e) => setCurrency(e.target.value as "ARS" | "USD")} className={inputClass}>
              <option value="ARS">Pesos (ARS)</option>
              <option value="USD">Dólares (USD)</option>
            </select>
          </div>
        ) : null}
        {has("from") ? (
          <div>
            <Label htmlFor="from_account_id">{label("from")}</Label>
            <select id="from_account_id" name="from_account_id" required value={fromId} onChange={(e) => setFromId(e.target.value)} className={inputClass}>
              <option value="">Elegí una cuenta</option>
              {accountOptions((acc) => (isExchange ? true : !to || acc.currency === to.currency))}
            </select>
          </div>
        ) : null}
        {has("to") ? (
          <div>
            <Label htmlFor="to_account_id">{label("to")}</Label>
            <select id="to_account_id" name="to_account_id" required value={toId} onChange={(e) => setToId(e.target.value)} className={inputClass}>
              <option value="">Elegí una cuenta</option>
              {accountOptions((acc) =>
                isExchange ? !from || acc.currency !== from.currency : shortcut.kind === "transferencia" ? !from || (acc.currency === from.currency && acc.id !== from.id) : true,
              )}
            </select>
          </div>
        ) : null}
        {has("amount_to") ? (
          <div>
            <Label htmlFor="amount_to">
              {label("amount_to")} ({to?.currency ?? "ARS"})
            </Label>
            <input id="amount_to" name="amount_to" inputMode="decimal" required value={amountTo} onChange={(e) => setAmountTo(e.target.value)} placeholder="0,00" className={`${inputClass} tabular-nums`} />
            {a > 0 && at > 0 ? <p className="mt-1 text-xs text-zinc-400">Tipo de cambio efectivo: {rate(at / a)}</p> : null}
          </div>
        ) : null}
        {has("fee") ? (
          <div>
            <Label htmlFor="fee_amount">
              {label("fee")} ({opCurrency})
            </Label>
            <input
              id="fee_amount"
              name="fee_amount"
              inputMode="decimal"
              value={feeValue}
              onChange={(e) => {
                setFeeTouched(true);
                setFee(e.target.value);
              }}
              placeholder="0,00"
              className={`${inputClass} tabular-nums`}
            />
            <p className="mt-1 text-xs text-zinc-500">
              {from?.fee_pct != null
                ? `Sugerida con el ${rate(from.fee_pct)}% de ${from.name}. Corregila con lo que cobró realmente.`
                : "Lo que cobró la app o el banco. Se registra como gasto aparte."}
            </p>
          </div>
        ) : null}
        {has("category") ? (
          <div>
            <Label htmlFor="category_id">{label("category")}</Label>
            <select id="category_id" name="category_id" required defaultValue={defaultCat} className={inputClass}>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {has("counterparty") ? (
          <div>
            <Label htmlFor="counterparty">{label("counterparty")}</Label>
            <input id="counterparty" name="counterparty" maxLength={200} list={has("project") ? "vendors-list" : undefined} autoComplete="off" className={inputClass} />
            {has("project") && vendors.length > 0 ? (
              <datalist id="vendors-list">
                {vendors.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            ) : null}
          </div>
        ) : null}
        {has("project") ? (
          <div>
            <Label htmlFor="project_id">{label("project")}</Label>
            <select id="project_id" name="project_id" defaultValue={defaultProjectId ?? ""} className={inputClass}>
              <option value="">Sin proyecto (gasto general)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div>
          <Label htmlFor="effective_date">Fecha efectiva</Label>
          <input id="effective_date" name="effective_date" type="date" required defaultValue={today < minDate ? minDate : today} min={minDate} className={inputClass} />
        </div>
      </div>

      <div>
        <Label htmlFor="description">Descripción</Label>
        <input
          id="description"
          name="description"
          required
          minLength={3}
          maxLength={300}
          defaultValue={isExchange ? "Cambio de dólares para cubrir faltante" : undefined}
          placeholder="Ej.: Anticipo 50% video institucional"
          className={inputClass}
        />
      </div>

      {has("fee") && a > 0 && f > 0 ? (
        <Notice>
          Salen {money(a + f, opCurrency)} de {from?.name ?? "la cuenta de origen"}: {money(a, opCurrency)} {isExchange ? "convertidos" : "transferidos"} +{" "}
          {money(f, opCurrency)} de comisión (gasto).
        </Notice>
      ) : null}
      {shortcut.kind === "gasto_bolsillo" ? (
        <Notice>Esto no cambia la caja: queda registrado el gasto y lo que Meraki le debe reintegrar al socio.</Notice>
      ) : null}
      {isExchange ? <Notice>Un cambio de moneda no es ingreso ni gasto: sólo pasa dinero de una caja a otra al tipo de cambio real.</Notice> : null}

      {state.error ? <Notice tone="error">{state.error}</Notice> : null}

      <div className="sticky bottom-20 z-10 -mx-4 flex flex-col gap-2 bg-zinc-950/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:flex-row md:bg-transparent md:p-0">
        <button name="status" value="confirmado" className={buttonClass} disabled={pending}>
          {pending ? "Guardando…" : "Confirmar movimiento"}
        </button>
        <button name="status" value="pendiente" className={secondaryButtonClass} disabled={pending}>
          Guardar como pendiente
        </button>
      </div>
      {dialog}
    </form>
  );
}
