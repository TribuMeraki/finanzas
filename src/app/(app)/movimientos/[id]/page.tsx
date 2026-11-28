import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { ConfirmForm } from "@/components/confirm";
import { describeFlow } from "@/components/operation-list";
import { Amount, Card, CardTitle, inputClass, Label, Notice, PageHeader, StatusBadge } from "@/components/ui";
import { getMasterData, getMemberNames, getPermissions, getSession } from "@/lib/data";
import { date, dateTime, money, rate, toNumber } from "@/lib/format";
import { KIND_LABEL, STATUS_LABEL } from "@/lib/operations";
import type { Attachment, AuditEntry, Operation } from "@/lib/types";
import { confirmOperation, voidOperation } from "../../actions";
import { AttachmentUpload } from "./attachments";

export const metadata: Metadata = { title: "Movimiento" };

type Line = { id: number; currency: string; debit: string; credit: string; ledger_accounts: { name: string } | null };

export default async function OperationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; nuevo?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const { supabase, user } = await getSession();
  const { data: opData } = await supabase.from("operations").select("*").eq("id", id).maybeSingle();
  if (!opData) notFound();
  const op = opData as Operation;

  const [{ accounts, partners, categories }, perms, names, linesRes, attRes, reversalRes, auditRes] = await Promise.all([
    getMasterData(),
    getPermissions(),
    getMemberNames(),
    supabase
      .from("journal_entries")
      .select("journal_lines(id, currency, debit, credit, ledger_accounts(name))")
      .eq("operation_id", id)
      .maybeSingle(),
    supabase.from("attachments").select("*").eq("operation_id", id).order("created_at"),
    supabase.from("operations").select("id, number").eq("reverses_id", id).maybeSingle(),
    supabase.from("audit_log").select("*").eq("table_name", "operations").eq("record_id", id).order("at"),
  ]);

  const lines = ((linesRes.data as unknown as { journal_lines: Line[] } | null)?.journal_lines ?? []).sort((a, b) => a.id - b.id);
  const attachments = (attRes.data ?? []) as Attachment[];
  const reversal = reversalRes.data as { id: string; number: number } | null;
  const audit = (auditRes.data ?? []) as AuditEntry[];
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const partnerMap = new Map(partners.map((p) => [p.id, p]));
  const category = categories.find((c) => c.id === op.category_id);

  let original: { id: string; number: number } | null = null;
  if (op.reverses_id) {
    const { data } = await supabase.from("operations").select("id, number").eq("id", op.reverses_id).maybeSingle();
    original = data as { id: string; number: number } | null;
  }

  const signed = await Promise.all(
    attachments.map(async (a) => {
      const { data } = await supabase.storage.from("comprobantes").createSignedUrl(a.storage_path, 600);
      return { ...a, url: data?.signedUrl ?? null };
    }),
  );

  const isDraft = op.status === "borrador" || op.status === "pendiente";
  const canDiscard = isDraft && (op.created_by === user.id || perms.isAdmin);
  const canReverse = op.status === "confirmado" && op.kind !== "reversion" && perms.can("anular_confirmados");

  const rows: [string, React.ReactNode][] = [
    ["Tipo", KIND_LABEL[op.kind]],
    ["Fecha efectiva", date(op.effective_date)],
    ["Flujo", describeFlow(op, accMap, partnerMap) || "—"],
    ...(op.amount_to && op.currency_to
      ? ([
          ["Recibido", money(op.amount_to, op.currency_to)],
          ["Tipo de cambio", rate(op.exchange_rate)],
        ] as [string, React.ReactNode][])
      : []),
    ...(toNumber(op.fee_amount) > 0
      ? ([
          ["Comisión", money(op.fee_amount, op.currency)],
          ["Total que salió", money(toNumber(op.amount) + toNumber(op.fee_amount), op.currency)],
        ] as [string, React.ReactNode][])
      : []),
    ...(category ? ([["Categoría", category.name]] as [string, React.ReactNode][]) : []),
    ...(op.counterparty ? ([["Contraparte", op.counterparty]] as [string, React.ReactNode][]) : []),
    ["Registrado por", `${names[op.created_by] ?? "—"} · ${dateTime(op.created_at)}`],
    ...(op.confirmed_at ? ([["Confirmado por", `${names[op.confirmed_by ?? ""] ?? "—"} · ${dateTime(op.confirmed_at)}`]] as [string, React.ReactNode][]) : []),
    ...(op.voided_at ? ([["Anulado por", `${names[op.voided_by ?? ""] ?? "—"} · ${dateTime(op.voided_at)}`]] as [string, React.ReactNode][]) : []),
    ...(op.void_reason ? ([["Motivo", op.void_reason]] as [string, React.ReactNode][]) : []),
  ];

  return (
    <>
      <PageHeader
        title={`#${op.number} · ${op.description}`}
        subtitle={
          <Link href="/movimientos" className="hover:text-zinc-100">
            ‹ Movimientos
          </Link>
        }
      />

      <div className="mb-4 flex flex-col gap-2">
        {sp.nuevo && op.status === "confirmado" ? <Notice tone="ok">Movimiento registrado y confirmado.</Notice> : null}
        {sp.nuevo && isDraft ? <Notice>Guardado como pendiente: no afecta los saldos hasta que se confirme.</Notice> : null}
        {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}
        {reversal ? (
          <Notice tone="warn">
            Anulada mediante la reversión <Link href={`/movimientos/${reversal.id}`} className="underline">#{reversal.number}</Link>.
          </Notice>
        ) : null}
        {original ? (
          <Notice>
            Esta reversión anula la operación <Link href={`/movimientos/${original.id}`} className="underline">#{original.number}</Link>.
          </Notice>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="flex flex-col gap-4 md:col-span-2">
          <Card className="p-4">
            <div className="flex items-center justify-between">
              <Amount value={op.amount} currency={op.currency} className="text-3xl font-semibold text-zinc-50" />
              <StatusBadge status={op.status} label={STATUS_LABEL[op.status]} />
            </div>
            <dl className="mt-4 divide-y divide-zinc-800/80 text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 py-2.5">
                  <dt className="text-zinc-500">{k}</dt>
                  <dd className="text-right text-zinc-200">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card>
            <CardTitle>Asiento en el libro mayor</CardTitle>
            {lines.length === 0 ? (
              <p className="px-4 pb-4 text-sm text-zinc-500">Sin asiento: sólo los movimientos confirmados impactan en los saldos.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr>
                    <th className="px-4 py-2 text-left font-normal">Cuenta</th>
                    <th className="px-2 py-2 text-right font-normal">Debe</th>
                    <th className="px-4 py-2 text-right font-normal">Haber</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80">
                  {lines.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 text-zinc-300">{l.ledger_accounts?.name}</td>
                      <td className="px-2 py-2.5 text-right">{Number(l.debit) ? <Amount value={l.debit} currency={l.currency} /> : ""}</td>
                      <td className="px-4 py-2.5 text-right">{Number(l.credit) ? <Amount value={l.credit} currency={l.currency} /> : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          {audit.length > 0 ? (
            <Card>
              <CardTitle>Historial</CardTitle>
              <ul className="divide-y divide-zinc-800/80 text-sm">
                {audit.map((a) => (
                  <li key={a.id} className="flex justify-between gap-4 px-4 py-2.5">
                    <span className="text-zinc-300">
                      {a.action === "insert"
                        ? "Creado"
                        : `Estado: ${STATUS_LABEL[(a.old_data?.status as Operation["status"]) ?? "borrador"]} → ${
                            STATUS_LABEL[(a.new_data?.status as Operation["status"]) ?? "borrador"]
                          }`}
                    </span>
                    <span className="text-right text-xs text-zinc-500">
                      {names[a.actor ?? ""] ?? "sistema"} · {dateTime(a.at)}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-4">
          <Card className="p-4">
            <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">Comprobantes</h2>
            {signed.length > 0 ? (
              <ul className="mb-3 flex flex-col gap-2">
                {signed.map((a) => (
                  <li key={a.id}>
                    <a href={a.url ?? "#"} target="_blank" rel="noreferrer" className="block truncate rounded-lg bg-zinc-950 px-3 py-2 text-sm text-emerald-300 hover:underline">
                      {a.file_name}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mb-3 text-sm text-zinc-500">Sin comprobantes.</p>
            )}
            <AttachmentUpload operationId={op.id} />
          </Card>

          {isDraft ? (
            <Card className="p-4">
              <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">Confirmar</h2>
              <p className="mb-3 text-sm text-zinc-400">Al confirmar se genera el asiento y se actualizan los saldos.</p>
              <ConfirmForm action={confirmOperation} title={`¿Confirmar #${op.number} por ${money(op.amount, op.currency)}?`}>
                <input type="hidden" name="id" value={op.id} />
                <button className="h-12 w-full rounded-xl bg-emerald-500 text-base font-semibold text-zinc-950 hover:bg-emerald-400 md:h-10 md:text-sm">
                  Confirmar movimiento
                </button>
              </ConfirmForm>
            </Card>
          ) : null}

          {canDiscard || canReverse ? (
            <Card className="p-4">
              <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">
                {canReverse ? "Anular con reversión" : "Descartar"}
              </h2>
              <p className="mb-3 text-sm text-zinc-400">
                {canReverse
                  ? "Se crea un asiento espejo con fecha de hoy. El movimiento original queda en el historial como anulado."
                  : "El borrador queda en el historial como anulado."}
              </p>
              <ActionForm
                action={voidOperation}
                submitLabel={canReverse ? "Anular movimiento" : "Descartar"}
                confirmMessage={canReverse ? `¿Anular #${op.number} con una reversión?` : `¿Descartar #${op.number}?`}
              >
                <input type="hidden" name="id" value={op.id} />
                <div>
                  <Label htmlFor="reason">Motivo</Label>
                  <input id="reason" name="reason" required minLength={3} className={inputClass} placeholder="Ej.: importe mal cargado" />
                </div>
              </ActionForm>
            </Card>
          ) : op.status === "confirmado" && op.kind !== "reversion" ? (
            <p className="px-1 text-xs text-zinc-500">Para anular un movimiento confirmado hace falta un administrador.</p>
          ) : null}
        </div>
      </div>
    </>
  );
}
