import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { ConfirmForm } from "@/components/confirm";
import { InvoiceList } from "@/components/invoice-list";
import { OperationList } from "@/components/operation-list";
import { Amount, ButtonLink, Card, CardTitle, EmptyState, inputClass, Label, Notice, PageHeader } from "@/components/ui";
import { getMasterData, getMemberNames, getSession } from "@/lib/data";
import { date, dateTime, todayAR, toNumber } from "@/lib/format";
import { getInvoiceFormData } from "@/lib/invoice-options";
import {
  BUDGET_STATUS_LABEL,
  milestoneProgress,
  PROJECT_STATUS_LABEL,
  PROJECT_STATUS_STYLE,
  termsLabel,
  WHEN_LABEL,
} from "@/lib/projects";
import type { AuditEntry, Budget, InvoiceView, Operation, ProjectCost, ProjectSummary, Vendor } from "@/lib/types";
import { InvoiceForm } from "../../facturas/invoice-form";
import { createBudget, setBudgetStatus } from "../actions";

export const metadata: Metadata = { title: "Proyecto" };

const TABS = [
  { key: "resumen", label: "Resumen" },
  { key: "presupuesto", label: "Presupuesto" },
  { key: "facturacion", label: "Facturación y cobros" },
  { key: "gastos", label: "Gastos y proveedores" },
  { key: "historial", label: "Historial" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; error?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tab: Tab = (TABS.find((t) => t.key === sp.tab)?.key ?? "resumen") as Tab;

  const { supabase } = await getSession();
  const { data } = await supabase.from("v_projects").select("*").eq("id", id).maybeSingle();
  if (!data) notFound();
  const p = data as ProjectSummary;

  const [invRes, costRes, budgetRes] = await Promise.all([
    supabase.from("v_invoices").select("*").eq("project_id", id).order("issue_date", { ascending: false }),
    supabase.from("v_project_costs").select("*").eq("project_id", id),
    supabase.from("budgets").select("*").eq("project_id", id).order("version", { ascending: false }),
  ]);
  const invoices = (invRes.data ?? []) as InvoiceView[];
  const costs = (costRes.data ?? []) as ProjectCost[];
  const budgets = (budgetRes.data ?? []) as Budget[];
  const budget = p.approved_budget === null ? null : toNumber(p.approved_budget);
  return (
    <>
      <PageHeader
        title={p.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link href="/proyectos" className="hover:text-zinc-100">
              ‹ Proyectos
            </Link>
            <span>· {p.client_name}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${PROJECT_STATUS_STYLE[p.status]}`}>{PROJECT_STATUS_LABEL[p.status]}</span>
          </span>
        }
        action={<ButtonLink href={`/proyectos/${id}/editar`} variant="ghost">Editar</ButtonLink>}
      />

      <nav className="-mx-4 mb-4 flex gap-1 overflow-x-auto px-4 md:mx-0 md:px-0" aria-label="Secciones del proyecto">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/proyectos/${id}?tab=${t.key}`}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${t.key === tab ? "bg-zinc-100 text-zinc-900" : "border border-zinc-800 text-zinc-300"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {sp.error ? (
        <div className="mb-4">
          <Notice tone="error">{sp.error}</Notice>
        </div>
      ) : null}

      {tab === "resumen" ? <Summary p={p} budget={budget} invoices={invoices} costs={costs} /> : null}
      {tab === "presupuesto" ? <Budgets p={p} budgets={budgets} /> : null}
      {tab === "facturacion" ? <Billing p={p} invoices={invoices} /> : null}
      {tab === "gastos" ? <Costs p={p} costs={costs} /> : null}
      {tab === "historial" ? <History p={p} budgets={budgets} invoices={invoices} /> : null}
    </>
  );
}

function Kpi({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <Card className="p-4">
      <p className="text-xs uppercase tracking-wider text-zinc-400">{label}</p>
      <div className="mt-1 text-lg font-semibold">{children}</div>
      {hint ? <p className="mt-1 text-xs text-zinc-500">{hint}</p> : null}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Resumen
// ---------------------------------------------------------------------
function Summary({ p, budget, invoices, costs }: { p: ProjectSummary; budget: number | null; invoices: InvoiceView[]; costs: ProjectCost[] }) {
  const cur = p.currency;
  const progress = milestoneProgress(p.payment_terms, budget, invoices);
  const same = costs.find((c) => c.currency === cur);
  const other = costs.filter((c) => c.currency !== cur);
  const invoiced = toNumber(p.invoiced);
  const collected = toNumber(p.collected);
  const costTotal = toNumber(same?.total);
  const paid = toNumber(same?.paid);
  const costCount = costs.reduce((s, c) => s + Number(c.operations), 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Presupuesto aprobado" hint={p.approved_version ? `Versión ${p.approved_version}` : <Link href={`/proyectos/${p.id}?tab=presupuesto`} className="text-emerald-400">Cargar presupuesto</Link>}>
          {budget === null ? <span className="text-zinc-500">—</span> : <Amount value={budget} currency={cur} />}
        </Kpi>
        <Kpi label="Facturado">
          <Amount value={invoiced} currency={cur} />
        </Kpi>
        <Kpi label="Cobrado">
          <Amount value={collected} currency={cur} className="text-emerald-300" />
        </Kpi>
        <Kpi label="Por facturar" hint={budget === null ? "Sin presupuesto aprobado" : invoiced > budget ? "Se facturó más que el presupuesto" : undefined}>
          {p.to_invoice === null ? <span className="text-zinc-500">—</span> : <Amount value={p.to_invoice} currency={cur} />}
        </Kpi>
        <Kpi label="Por cobrar" hint={p.open_invoices ? `${p.open_invoices} factura(s) abiertas` : undefined}>
          <Amount value={p.to_collect} currency={cur} className={toNumber(p.to_collect) > 0 ? "text-amber-300" : ""} />
        </Kpi>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardTitle>Esquema de cobro</CardTitle>
          <ul className="divide-y divide-zinc-800/80 text-sm">
            {progress.rows.map((r) => (
              <li key={r.label} className="px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-100">
                    {r.label} <span className="text-zinc-500">· {r.pct}% · {WHEN_LABEL[r.when ?? "otro"].toLowerCase()}</span>
                  </span>
                  {r.expected !== null ? <Amount value={r.expected} currency={cur} className="text-zinc-300" /> : null}
                </div>
                <p className="mt-1 text-xs text-zinc-500">
                  Facturado <Amount value={r.invoiced} currency={cur} /> · Cobrado <Amount value={r.collected} currency={cur} />
                  {r.expected !== null && r.invoiced < r.expected ? (
                    <span className="text-amber-300/80">
                      {" "}· falta facturar <Amount value={r.expected - r.invoiced} currency={cur} />
                    </span>
                  ) : null}
                </p>
              </li>
            ))}
            {progress.otherInvoiced > 0 ? (
              <li className="px-4 py-3 text-xs text-zinc-400">
                Otros conceptos: facturado <Amount value={progress.otherInvoiced} currency={cur} />, cobrado{" "}
                <Amount value={progress.otherCollected} currency={cur} />
              </li>
            ) : null}
          </ul>
        </Card>

        <Card>
          <CardTitle>Resultado preliminar</CardTitle>
          <dl className="divide-y divide-zinc-800/80 px-4 text-sm">
            <div className="flex justify-between py-2.5">
              <dt className="text-zinc-400">Facturado</dt>
              <dd><Amount value={invoiced} currency={cur} /></dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-zinc-400">Costos directos imputados</dt>
              <dd><Amount value={-costTotal} currency={cur} /></dd>
            </div>
            <div className="flex justify-between py-2.5 font-semibold">
              <dt className="text-zinc-200">Resultado sobre lo facturado</dt>
              <dd><Amount value={invoiced - costTotal} currency={cur} signed /></dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-zinc-400">Caja del proyecto (cobrado − pagado)</dt>
              <dd><Amount value={collected - paid} currency={cur} signed /></dd>
            </div>
          </dl>
          <div className="px-4 pt-1 pb-4 text-xs text-zinc-500">
            <p>
              Incluye {costCount} gasto(s) imputado(s) a este proyecto
              {same && toNumber(same.out_of_pocket) > 0 ? (
                <>
                  , de los cuales <Amount value={same.out_of_pocket} currency={cur} /> los pagó un socio de su bolsillo (pendientes de reintegro)
                </>
              ) : null}
              {same && toNumber(same.bank_fees) > 0 ? (
                <>
                  , más <Amount value={same.bank_fees} currency={cur} /> que el banco descontó en impuestos al acreditar los cobros
                </>
              ) : null}
              . No incluye sueldos, adicionales por rodaje ni gastos generales de Meraki: todavía no se distribuyen por proyecto.
            </p>
            {other.length > 0 ? (
              <p className="mt-2 text-amber-300/80">
                Hay costos en otra moneda que no se suman al resultado:{" "}
                {other.map((c, i) => (
                  <span key={c.currency}>
                    {i ? ", " : ""}
                    <Amount value={c.total} currency={c.currency} />
                  </span>
                ))}
                .
              </p>
            ) : null}
          </div>
        </Card>
      </div>

      <Card>
        <CardTitle action={<Link href={`/proyectos/${p.id}/editar`} className="text-xs text-zinc-400 hover:text-zinc-100">Editar</Link>}>Ficha</CardTitle>
        <dl className="grid grid-cols-1 gap-x-6 px-4 pb-4 text-sm md:grid-cols-2">
          {(
            [
              ["Cliente", p.client_name],
              ["Tipo de servicio", p.service_type ?? "—"],
              ["Moneda", cur === "USD" ? "Dólares (USD)" : "Pesos (ARS)"],
              ["Fechas", `${date(p.start_date)} → ${date(p.end_date)}`],
              ["Condiciones de cobro", termsLabel(p.payment_terms)],
              ["Descripción", p.description ?? "—"],
            ] as [string, string][]
          ).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 border-b border-zinc-800/80 py-2.5">
              <dt className="text-zinc-500">{k}</dt>
              <dd className="text-right text-zinc-200">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------
// Presupuesto
// ---------------------------------------------------------------------
function Budgets({ p, budgets }: { p: ProjectSummary; budgets: Budget[] }) {
  const statusButton = (b: Budget, status: "enviado" | "aprobado" | "rechazado", label: string, primary = false) => (
    <ConfirmForm
      action={setBudgetStatus}
      title={
        status === "aprobado"
          ? `¿Aprobar la versión ${b.version}?${budgets.some((x) => x.status === "aprobado") ? " La versión aprobada actual pasa a reemplazada." : ""}`
          : `¿Marcar la versión ${b.version} como ${BUDGET_STATUS_LABEL[status].toLowerCase()}?`
      }
    >
      <input type="hidden" name="id" value={b.id} />
      <input type="hidden" name="project_id" value={p.id} />
      <input type="hidden" name="status" value={status} />
      <button className={`rounded-lg px-3 py-1.5 text-xs ${primary ? "bg-emerald-500 font-semibold text-zinc-950" : "border border-zinc-700 text-zinc-300"}`}>{label}</button>
    </ConfirmForm>
  );

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <Card className="md:col-span-2">
        <CardTitle>Versiones</CardTitle>
        {budgets.length === 0 ? (
          <EmptyState>Todavía no hay presupuestos para este proyecto.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-800/80">
            {budgets.map((b) => (
              <li key={b.id} className="px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className={`text-sm ${b.status === "reemplazado" || b.status === "rechazado" ? "text-zinc-500" : "text-zinc-100"}`}>
                      Versión {b.version}{" "}
                      <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] ${b.status === "aprobado" ? "bg-emerald-500/10 text-emerald-300" : "bg-zinc-800 text-zinc-400"}`}>
                        {BUDGET_STATUS_LABEL[b.status]}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {b.issued_on ? `Enviado ${date(b.issued_on)}` : `Cargado ${dateTime(b.created_at)}`}
                      {b.approved_on ? ` · aprobado ${date(b.approved_on)}` : ""}
                    </p>
                  </div>
                  <Amount value={b.amount} currency={b.currency} className="text-base font-semibold" />
                </div>
                {b.notes ? <p className="mt-1 text-xs text-zinc-400">{b.notes}</p> : null}
                {b.status === "borrador" || b.status === "enviado" || b.status === "rechazado" ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {statusButton(b, "aprobado", "Aprobar", true)}
                    {b.status === "borrador" ? statusButton(b, "enviado", "Marcar enviado") : null}
                    {b.status !== "rechazado" ? statusButton(b, "rechazado", "Rechazado") : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">Nueva versión</h2>
        <ActionForm action={createBudget} submitLabel="Cargar presupuesto" confirmMessage="¿Cargar esta versión del presupuesto?" resetOnSuccess>
          <input type="hidden" name="project_id" value={p.id} />
          <div>
            <Label htmlFor="b_amount">Importe total ({p.currency})</Label>
            <input id="b_amount" name="amount" required inputMode="decimal" autoComplete="off" placeholder="0,00" className={`${inputClass} text-xl font-semibold tabular-nums`} />
          </div>
          <div>
            <Label htmlFor="b_issued">Fecha de envío al cliente</Label>
            <input id="b_issued" name="issued_on" type="date" className={inputClass} />
          </div>
          <div>
            <Label htmlFor="b_status">Estado</Label>
            <select id="b_status" name="status" defaultValue="borrador" className={inputClass}>
              <option value="borrador">Borrador</option>
              <option value="enviado">Enviado al cliente</option>
              <option value="aprobado">Aprobado por el cliente</option>
            </select>
          </div>
          <div>
            <Label htmlFor="b_notes">Detalle o cambios</Label>
            <textarea id="b_notes" name="notes" rows={3} maxLength={1000} className={inputClass} placeholder="Ej.: incluye 2 jornadas de rodaje y edición" />
          </div>
        </ActionForm>
        <p className="mt-3 text-xs text-zinc-500">
          Un presupuesto aprobado no se edita: si cambia, cargá una versión nueva y aprobala. La anterior queda en el historial.
        </p>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------
// Facturación y cobros
// ---------------------------------------------------------------------
async function Billing({ p, invoices }: { p: ProjectSummary; invoices: InvoiceView[] }) {
  const form = p.status === "cancelado" ? null : await getInvoiceFormData(p.id);
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <Card className="md:col-span-2">
        <CardTitle>
          Facturas · por cobrar <Amount value={p.to_collect} currency={p.currency} className="normal-case" />
        </CardTitle>
        {invoices.length === 0 ? <EmptyState>Todavía no hay facturas.</EmptyState> : <InvoiceList invoices={invoices} />}
        <p className="px-4 pt-1 pb-4 text-xs text-zinc-500">Tocá una factura para registrar cobros totales o parciales.</p>
      </Card>
      <Card className="p-4">
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">Nueva factura</h2>
        {form ? (
          form.issuers.length === 0 ? (
            <p className="text-sm text-zinc-400">Tu usuario no está vinculado a un socio. Pedile a un administrador que lo vincule en Configuración.</p>
          ) : (
            <InvoiceForm
              projects={form.options}
              fixedProjectId={p.id}
              partners={form.issuers}
              defaultPartnerId={form.defaultPartnerId}
              today={todayAR()}
              minDate={form.minDate}
            />
          )
        ) : (
          <p className="text-sm text-zinc-400">El proyecto está cancelado.</p>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------
// Gastos y proveedores
// ---------------------------------------------------------------------
async function Costs({ p, costs }: { p: ProjectSummary; costs: ProjectCost[] }) {
  const { supabase } = await getSession();
  const [{ accounts, partners }, opsRes, vendorsRes] = await Promise.all([
    getMasterData(),
    supabase
      .from("operations")
      .select("*")
      .eq("project_id", p.id)
      .in("kind", ["egreso", "gasto_bolsillo"])
      .order("effective_date", { ascending: false })
      .order("number", { ascending: false }),
    supabase.from("vendors").select("*"),
  ]);
  const ops = (opsRes.data ?? []) as Operation[];
  const vendors = new Map(((vendorsRes.data ?? []) as Vendor[]).map((v) => [v.id, v.name]));
  const byVendor = new Map<string, { name: string; currency: string; total: number; count: number }>();
  for (const o of ops.filter((o) => o.status === "confirmado")) {
    const name = o.vendor_id ? vendors.get(o.vendor_id) ?? "—" : o.counterparty ?? "Sin proveedor";
    const key = `${name}|${o.currency}`;
    const row = byVendor.get(key) ?? { name, currency: o.currency, total: 0, count: 0 };
    row.total += toNumber(o.amount);
    row.count += 1;
    byVendor.set(key, row);
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <Card className="md:col-span-2">
        <CardTitle
          action={
            <Link href={`/movimientos/nuevo?tipo=proveedor&proyecto=${p.id}`} className="text-xs text-emerald-400">
              + Registrar gasto
            </Link>
          }
        >
          Gastos imputados
        </CardTitle>
        {ops.length === 0 ? (
          <EmptyState action={<ButtonLink href={`/movimientos/nuevo?tipo=proveedor&proyecto=${p.id}`}>Registrar un gasto</ButtonLink>}>
            Todavía no hay gastos imputados a este proyecto.
          </EmptyState>
        ) : (
          <OperationList operations={ops} accounts={accounts} partners={partners} />
        )}
        <p className="px-4 pt-1 pb-4 text-xs text-zinc-500">
          Para imputar un gasto ya registrado, abrilo desde Movimientos y elegí el proyecto. Se pagan desde la caja común, sin importar quién facturó.
        </p>
      </Card>
      <div className="flex flex-col gap-4">
        <Card>
          <CardTitle>Totales</CardTitle>
          <ul className="divide-y divide-zinc-800/80 text-sm">
            {costs.length === 0 ? <li className="px-4 py-3 text-zinc-500">Sin costos.</li> : null}
            {costs.map((c) => (
              <li key={c.currency} className="px-4 py-3">
                <div className="flex justify-between">
                  <span className="text-zinc-300">Total {c.currency}</span>
                  <Amount value={c.total} currency={c.currency} className="font-semibold" />
                </div>
                <p className="mt-1 text-xs text-zinc-500">
                  Pagado desde la caja <Amount value={c.paid ?? 0} currency={c.currency} /> · de bolsillo{" "}
                  <Amount value={c.out_of_pocket ?? 0} currency={c.currency} />
                  {toNumber(c.bank_fees) > 0 ? (
                    <>
                      {" "}· impuestos bancarios en cobros <Amount value={c.bank_fees} currency={c.currency} />
                    </>
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardTitle>Proveedores</CardTitle>
          <ul className="divide-y divide-zinc-800/80 text-sm">
            {byVendor.size === 0 ? <li className="px-4 py-3 text-zinc-500">Sin proveedores.</li> : null}
            {[...byVendor.values()]
              .sort((a, b) => b.total - a.total)
              .map((v) => (
                <li key={`${v.name}-${v.currency}`} className="flex justify-between gap-3 px-4 py-2.5">
                  <span className="truncate text-zinc-300">
                    {v.name} <span className="text-xs text-zinc-500">({v.count})</span>
                  </span>
                  <Amount value={v.total} currency={v.currency} />
                </li>
              ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Historial
// ---------------------------------------------------------------------
async function History({ p, budgets, invoices }: { p: ProjectSummary; budgets: Budget[]; invoices: InvoiceView[] }) {
  const { supabase } = await getSession();
  const ids = [p.id, ...budgets.map((b) => b.id), ...invoices.map((i) => i.id)];
  const [{ accounts, partners }, names, auditRes, opsRes] = await Promise.all([
    getMasterData(),
    getMemberNames(),
    supabase.from("audit_log").select("*").in("table_name", ["projects", "budgets", "invoices"]).in("record_id", ids).order("at", { ascending: false }).limit(100),
    supabase.from("operations").select("*").eq("project_id", p.id).order("effective_date", { ascending: false }).order("number", { ascending: false }).limit(200),
  ]);
  const audit = (auditRes.data ?? []) as AuditEntry[];
  const ops = (opsRes.data ?? []) as Operation[];

  const describe = (a: AuditEntry) => {
    const n = (a.new_data ?? {}) as Record<string, unknown>;
    const o = (a.old_data ?? {}) as Record<string, unknown>;
    if (a.table_name === "projects") {
      if (a.action === "insert") return "Proyecto creado";
      const changed = Object.keys(n).filter((k) => !["updated_at"].includes(k) && JSON.stringify(n[k]) !== JSON.stringify(o[k]));
      const label: Record<string, string> = {
        name: "nombre", client_id: "cliente", service_type: "tipo de servicio", description: "descripción", currency: "moneda",
        start_date: "inicio", end_date: "finalización", status: "estado", payment_terms: "esquema de cobro",
      };
      if (changed.includes("status")) return `Estado: ${PROJECT_STATUS_LABEL[o.status as ProjectSummary["status"]]} → ${PROJECT_STATUS_LABEL[n.status as ProjectSummary["status"]]}`;
      return `Cambios: ${changed.map((k) => label[k] ?? k).join(", ") || "—"}`;
    }
    if (a.table_name === "budgets") {
      if (a.action === "insert") return `Presupuesto v${n.version} cargado (${BUDGET_STATUS_LABEL[n.status as Budget["status"]]})`;
      return `Presupuesto v${n.version}: ${BUDGET_STATUS_LABEL[o.status as Budget["status"]]} → ${BUDGET_STATUS_LABEL[n.status as Budget["status"]]}`;
    }
    return `Factura ${n.number} registrada`;
  };

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <Card>
        <CardTitle>Cambios</CardTitle>
        {audit.length === 0 ? (
          <EmptyState>Sin cambios registrados.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-800/80 text-sm">
            {audit.map((a) => (
              <li key={a.id} className="flex justify-between gap-4 px-4 py-2.5">
                <span className="text-zinc-300">{describe(a)}</span>
                <span className="shrink-0 text-right text-xs text-zinc-500">
                  {names[a.actor ?? ""] ?? "sistema"} · {dateTime(a.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardTitle>Movimientos del proyecto</CardTitle>
        {ops.length === 0 ? <EmptyState>Sin movimientos.</EmptyState> : <OperationList operations={ops} accounts={accounts} partners={partners} />}
      </Card>
    </div>
  );
}
