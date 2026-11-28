import Link from "next/link";
import { ObligationList } from "@/components/obligation-list";
import { OperationList } from "@/components/operation-list";
import { Amount, ButtonLink, Card, CardTitle, EmptyState, Notice, PageHeader } from "@/components/ui";
import { getAlerts } from "@/lib/alerts";
import { monthLabel, OBLIGATION_KIND_LABEL, syncRecurring } from "@/lib/commitments";
import { getMasterData, getSession } from "@/lib/data";
import { date, money, rate, todayAR, toNumber, type Currency } from "@/lib/format";
import type {
  AccountBalance,
  CommitmentSummary,
  ExchangeRate,
  InvoiceView,
  ObligationView,
  Operation,
  PartnerPosition,
  ProjectSummary,
} from "@/lib/types";

export default async function HomePage() {
  const { supabase } = await getSession();
  // Datos maestros y generación de recurrentes en paralelo (antes iban uno detrás del otro).
  const [{ accounts, partners }] = await Promise.all([getMasterData(), syncRecurring()]);

  const today = todayAR();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [alerts, reserveRes, balancesRes, positionsRes, recentRes, monthRes, pendingRes, rateRes, receivableRes, projectsRes, commitRes, upcomingRes] = await Promise.all([
    getAlerts(),
    supabase.from("monthly_closings").select("period, reserve").eq("status", "cerrado").order("period", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("v_account_balances").select("*").order("partner_name"),
    supabase.from("v_partner_positions").select("*").order("name"),
    supabase.from("operations").select("*").order("effective_date", { ascending: false }).order("number", { ascending: false }).limit(8),
    supabase
      .from("operations")
      .select("kind, amount, currency, fee_amount")
      .eq("status", "confirmado")
      .in("kind", ["ingreso", "cobro", "egreso", "gasto_bolsillo", "transferencia", "cambio_moneda"])
      .gte("effective_date", monthStart)
      .lte("effective_date", today),
    supabase.from("operations").select("id", { count: "exact", head: true }).in("status", ["borrador", "pendiente"]),
    supabase.from("v_last_exchange_rate").select("*").maybeSingle(),
    supabase.from("v_invoices").select("currency, outstanding, state").eq("voided", false).gt("outstanding", 0),
    supabase.from("v_projects").select("*").in("status", ["propuesta", "en_curso"]).order("number", { ascending: false }).limit(5),
    supabase.from("v_commitments_summary").select("*"),
    supabase
      .from("v_obligations")
      .select("*")
      .is("voided_at", null)
      .gt("pending", 0)
      .order("due_date", { ascending: true, nullsFirst: false })
      .limit(6),
  ]);
  const commitments = (commitRes.data ?? []) as CommitmentSummary[];
  const upcoming = (upcomingRes.data ?? []) as ObligationView[];
  const receivables = (receivableRes.data ?? []) as Pick<InvoiceView, "currency" | "outstanding" | "state">[];
  const activeProjects = (projectsRes.data ?? []) as ProjectSummary[];
  const receivable = (cur: Currency) => receivables.filter((r) => r.currency === cur).reduce((s, r) => s + toNumber(r.outstanding), 0);
  const overdue = receivables.filter((r) => r.state === "vencida").length;

  const balances = (balancesRes.data ?? []) as AccountBalance[];
  const positions = (positionsRes.data ?? []) as PartnerPosition[];
  const recent = (recentRes.data ?? []) as Operation[];
  const monthOps = (monthRes.data ?? []) as Pick<Operation, "kind" | "amount" | "currency" | "fee_amount">[];
  const lastRate = rateRes.data as ExchangeRate | null;

  const by = (cur: Currency) => {
    const cash = balances.filter((b) => b.currency === cur).reduce((s, b) => s + toNumber(b.balance), 0);
    // Compromisos: sueldos, adicionales, cuotas, recurrentes y proveedores pendientes + reintegros y préstamos de socios.
    const committed = commitments.filter((c) => c.currency === cur);
    const commitmentsTotal = committed.reduce((s, c) => s + toNumber(c.pending), 0);
    const due30 = committed.reduce((s, c) => s + toNumber(c.due_30d), 0);
    const ops = monthOps.filter((o) => o.currency === cur);
    const income = ops.filter((o) => o.kind === "ingreso" || o.kind === "cobro").reduce((s, o) => s + toNumber(o.amount), 0);
    const expenses = ops
      .filter((o) => o.kind === "egreso" || o.kind === "gasto_bolsillo")
      .reduce((s, o) => s + toNumber(o.amount), 0) + ops.reduce((s, o) => s + toNumber(o.fee_amount), 0);
    return { cash, commitments: commitmentsTotal, due30, available: cash - commitmentsTotal, income, expenses };
  };
  const ars = by("ARS");
  const usd = by("USD");
  const hasUsd = balances.some((b) => b.currency === "USD");
  // Reserva del último cierre: es parte de la caja (clasificación), no plata extra.
  const lastReserve = reserveRes.data as { period: string; reserve: Record<string, { amount?: number }> | null } | null;
  const reserveOf = (cur: Currency) => toNumber(lastReserve?.reserve?.[cur]?.amount ?? 0);
  const usdInArs = lastRate ? usd.cash * toNumber(lastRate.exchange_rate) : null;

  const diffs = balances.filter((b) => b.last_difference !== null && toNumber(b.last_difference) !== 0);
  const neverReconciled = balances.filter((b) => b.active && !b.last_reconciled_on);
  const pendingCount = pendingRes.count ?? 0;

  if (accounts.length === 0) {
    return (
      <>
        <PageHeader title="Inicio" />
        <Card>
          <EmptyState action={<ButtonLink href="/configuracion">Ir a configuración</ButtonLink>}>
            Todavía no hay cuentas. Creá las cuentas bancarias de cada socio y después cargá los saldos iniciales.
          </EmptyState>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Inicio" subtitle={`Al ${date(today)}`} />

      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card className="p-4 md:col-span-1">
          <p className="text-xs uppercase tracking-wider text-zinc-400">Caja en pesos</p>
          <Amount value={ars.cash} className="mt-1 block text-3xl font-semibold text-zinc-50" />
          {hasUsd ? (
            <>
              <p className="mt-3 text-xs uppercase tracking-wider text-zinc-400">Caja en dólares</p>
              <Amount value={usd.cash} currency="USD" className="mt-1 block text-2xl font-semibold text-zinc-50" />
              <p className="mt-1 text-xs text-zinc-500">
                {usdInArs !== null && lastRate ? (
                  <>
                    ≈ {money(usdInArs)} al TC del último cambio ({rate(lastRate.exchange_rate)}, {date(lastRate.effective_date)})
                  </>
                ) : (
                  "Sin cambio registrado todavía: no se estima equivalente en pesos."
                )}
              </p>
            </>
          ) : (
            <p className="mt-1 text-xs text-zinc-500">Suma de movimientos confirmados</p>
          )}
        </Card>
        <div className="grid grid-cols-2 gap-3 md:col-span-2">
          <Link href="/compromisos">
            <Card className="h-full p-4 hover:border-zinc-700">
              <p className="text-xs uppercase tracking-wider text-zinc-400">Compromisos</p>
              <Amount value={ars.commitments} className="mt-1 block text-lg font-semibold text-amber-300" />
              {usd.commitments ? <Amount value={usd.commitments} currency="USD" className="block text-sm text-amber-300" /> : null}
              <p className="mt-1 text-xs text-zinc-500">
                {ars.due30 ? <>Próximos 30 días: {money(ars.due30)}. </> : null}Ver detalle ›
              </p>
            </Card>
          </Link>
          <Card className="p-4">
            <p className="text-xs uppercase tracking-wider text-zinc-400">Disponible en pesos</p>
            <Amount value={ars.available} signed={ars.available < 0} className="mt-1 block text-lg font-semibold text-emerald-300" />
            {hasUsd || usd.commitments ? (
              <Amount value={usd.available} currency="USD" signed={usd.available < 0} className="block text-sm text-emerald-300" />
            ) : null}
            <p className="mt-1 text-xs text-zinc-500">Caja real − compromisos pendientes</p>
            {lastReserve && (reserveOf("ARS") || reserveOf("USD")) ? (
              <Link href="/informes" className="mt-2 block border-t border-zinc-800 pt-2 text-xs text-zinc-400 hover:text-zinc-200">
                Reserva ({monthLabel(lastReserve.period)}): {reserveOf("ARS") ? money(reserveOf("ARS")) : null}
                {reserveOf("ARS") && reserveOf("USD") ? " + " : null}
                {reserveOf("USD") ? money(reserveOf("USD"), "USD") : null}
                <br />
                Libre después de la reserva: {money(ars.available - reserveOf("ARS"))}
                {reserveOf("USD") ? ` · ${money(usd.available - reserveOf("USD"), "USD")}` : null}
              </Link>
            ) : null}
          </Card>
          <Link href="/facturas?estado=pendientes" className="col-span-2">
            <Card className="p-4 hover:border-zinc-700">
              <p className="text-xs uppercase tracking-wider text-zinc-400">Facturas por cobrar</p>
              <Amount value={receivable("ARS")} className="mt-1 block text-lg font-semibold text-amber-300" />
              {receivable("USD") ? <Amount value={receivable("USD")} currency="USD" className="block text-sm text-amber-300" /> : null}
              <p className="mt-1 text-xs text-zinc-500">
                {receivables.length} factura(s) abiertas{overdue ? ` · ${overdue} vencida(s)` : ""}. No es dinero disponible hasta que se cobra.
              </p>
            </Card>
          </Link>
          <Card className="p-4">
            <p className="text-xs uppercase tracking-wider text-zinc-400">Ingresos cobrados del mes</p>
            <Amount value={ars.income} className="mt-1 block text-lg font-semibold" />
            {usd.income ? <Amount value={usd.income} currency="USD" className="block text-sm text-zinc-300" /> : null}
          </Card>
          <Card className="p-4">
            <p className="text-xs uppercase tracking-wider text-zinc-400">Gastos del mes</p>
            <Amount value={ars.expenses} className="mt-1 block text-lg font-semibold" />
            {usd.expenses ? <Amount value={usd.expenses} currency="USD" className="block text-sm text-zinc-300" /> : null}
            <p className="mt-1 text-xs text-zinc-500">Incluye comisiones</p>
          </Card>
        </div>
      </div>

      {alerts.length > 0 ? (
        <div className="mb-4 flex flex-col gap-2">
          {alerts.map((a) => (
            <Link key={a.key} href={a.href}>
              <Notice tone={a.tone}>
                <strong>{a.title}</strong>
                {a.detail ? <span className="block text-xs opacity-80">{a.detail}</span> : null}
              </Notice>
            </Link>
          ))}
        </div>
      ) : null}

      {diffs.length > 0 || pendingCount > 0 || neverReconciled.length > 0 ? (
        <div className="mb-4 flex flex-col gap-2">
          {diffs.map((b) => (
            <Link key={b.account_id} href={`/cuentas/${b.account_id}`}>
              <Notice tone="warn">
                Diferencia de conciliación en <strong>{b.account_name}</strong>: el banco informó{" "}
                <Amount value={b.last_bank_balance} currency={b.currency} /> al {date(b.last_reconciled_on)} (diferencia{" "}
                <Amount value={b.last_difference} currency={b.currency} />).
              </Notice>
            </Link>
          ))}
          {pendingCount > 0 ? (
            <Link href="/movimientos?estado=pendientes">
              <Notice>Hay {pendingCount} movimiento(s) en borrador o pendientes de confirmar.</Notice>
            </Link>
          ) : null}
          {neverReconciled.length > 0 ? (
            <Notice>
              Sin conciliar todavía: {neverReconciled.map((b) => b.account_name).join(", ")}.
            </Notice>
          ) : null}
        </div>
      ) : null}

      {commitments.length > 0 ? (
        <Card className="mb-4">
          <CardTitle action={<Link href="/compromisos" className="text-xs text-zinc-400 hover:text-zinc-100">Ver todos</Link>}>
            Compromisos pendientes
          </CardTitle>
          <ul className="grid grid-cols-1 gap-x-6 px-4 pb-2 text-sm md:grid-cols-2">
            {commitments
              .slice()
              .sort((a, b) => toNumber(b.pending) - toNumber(a.pending))
              .map((c) => (
                <li key={`${c.kind}-${c.currency}`} className="flex justify-between border-b border-zinc-800/60 py-2">
                  <span className="text-zinc-400">
                    {OBLIGATION_KIND_LABEL[c.kind]}
                    {c.overdue ? <span className="ml-1 text-xs text-rose-300">{c.overdue} vencido(s)</span> : null}
                  </span>
                  <Amount value={c.pending} currency={c.currency} className="text-amber-300" />
                </li>
              ))}
          </ul>
          {upcoming.length > 0 ? (
            <>
              <p className="px-4 pt-2 text-xs uppercase tracking-wider text-zinc-500">Próximos vencimientos</p>
              <ObligationList items={upcoming} />
            </>
          ) : null}
        </Card>
      ) : null}

      {activeProjects.length > 0 ? (
        <Card className="mb-4">
          <CardTitle action={<Link href="/proyectos" className="text-xs text-zinc-400 hover:text-zinc-100">Ver todos</Link>}>
            Proyectos activos
          </CardTitle>
          <ul className="divide-y divide-zinc-800/80">
            {activeProjects.map((p) => (
              <li key={p.id}>
                <Link href={`/proyectos/${p.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-zinc-800/40">
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-zinc-100">{p.name}</span>
                    <span className="block truncate text-xs text-zinc-500">{p.client_name}</span>
                  </span>
                  <span className="shrink-0 text-right text-xs">
                    <span className="block text-zinc-400">por cobrar</span>
                    <Amount value={p.to_collect} currency={p.currency} className={toNumber(p.to_collect) > 0 ? "text-amber-300" : "text-zinc-400"} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardTitle action={<Link href="/socios" className="text-xs text-zinc-400 hover:text-zinc-100">Ver socios</Link>}>
            Por socio
          </CardTitle>
          <ul className="divide-y divide-zinc-800/80">
            {positions
              .filter((p) => p.currency === "ARS" || toNumber(p.custody_balance) !== 0 || toNumber(p.reimbursements_due) !== 0)
              .filter((p) => p.active || toNumber(p.custody_balance) !== 0)
              .map((p) => (
                <li key={`${p.partner_id}-${p.currency}`} className="flex items-center justify-between px-4 py-3">
                  <div>
                    <p className="text-sm text-zinc-100">
                      {p.name} {p.currency === "USD" ? <span className="text-xs text-zinc-500">USD</span> : null}
                    </p>
                    {toNumber(p.reimbursements_due) > 0 ? (
                      <p className="text-xs text-amber-300/80">
                        Meraki le debe <Amount value={p.reimbursements_due} currency={p.currency} /> de reintegros
                      </p>
                    ) : null}
                  </div>
                  <Amount value={p.custody_balance} currency={p.currency} className="text-sm font-medium" />
                </li>
              ))}
          </ul>
          <ul className="divide-y divide-zinc-800/80 border-t border-zinc-800/80">
            {balances.map((b) => (
              <li key={b.account_id}>
                <Link href={`/cuentas/${b.account_id}`} className="flex items-center justify-between px-4 py-2.5 hover:bg-zinc-800/40">
                  <span className="truncate text-xs text-zinc-400">
                    {b.account_name}
                    {b.bank ? ` · ${b.bank}` : ""}
                  </span>
                  <Amount value={b.balance} currency={b.currency} className="text-xs text-zinc-300" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardTitle action={<Link href="/movimientos" className="text-xs text-zinc-400 hover:text-zinc-100">Ver todos</Link>}>
            Movimientos recientes
          </CardTitle>
          {recent.length === 0 ? (
            <EmptyState action={<ButtonLink href="/apertura">Cargar saldos iniciales</ButtonLink>}>
              Todavía no hay movimientos.
            </EmptyState>
          ) : (
            <OperationList operations={recent} accounts={accounts} partners={partners} />
          )}
        </Card>
      </div>
    </>
  );
}
