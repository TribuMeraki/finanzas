-- =====================================================================
-- Meraki Finanzas — Etapa 4: cierres e informes
-- Cierre mensual guiado (10 pasos), conciliación al cierre, reserva
-- acumulada, informe del período congelado, ajustes posteriores al
-- cierre, evolución mensual y proyección de caja.
--
-- Principios:
--   * El cierre NO crea ingresos ni egresos ni asientos: congela un
--     informe (snapshot) calculado del libro mayor y traslada saldos:
--     el saldo final congelado es el saldo inicial del mes siguiente.
--   * Un período cerrado no impide registrar operaciones. Si después del
--     cierre entra un asiento con fecha de un período cerrado, queda
--     registrado como AJUSTE POSTERIOR AL CIERRE (period_adjustments),
--     se muestra en el informe y lo revisa el administrador. Así:
--       saldo inicial recalculado = saldo final congelado + ajustes.
--   * La reserva común es una CLASIFICACIÓN del dinero que ya está en
--     caja (nunca se suma a la caja). Se confirma en cada cierre:
--       propuesta = reserva anterior + resultado del mes (100% del
--       excedente), sin bajar de 0 ni superar lo disponible
--       (caja − compromisos pendientes) al cierre.
--   * Todo es determinístico: los informes salen de funciones SQL que
--     sólo suman el libro mayor y los compromisos.
--   * Cerrar, reabrir y revisar ajustes requiere el permiso
--     "cerrar_periodos" (administradores por defecto). Cada socio sigue
--     conciliando sus cuentas como hasta ahora.
--
-- Se aplica en UNA sola ejecución (SQL Editor). Sólo AGREGA tablas,
-- vistas y funciones. No modifica ni borra datos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Permiso nuevo (sin dar permisos a nadie: admin por defecto)
-- ---------------------------------------------------------------------
update public.settings
   set value = jsonb_build_object('cerrar_periodos', false) || value
 where key = 'permisos';

-- Fecha de hoy en Argentina. Las pruebas pueden fijarla con la variable
-- de sesión meraki.today (la app no la usa).
create or replace function public.today_ar() returns date
language sql stable set search_path = public as $$
  select coalesce(nullif(current_setting('meraki.today', true), '')::date,
                  (now() at time zone 'America/Argentina/Buenos_Aires')::date);
$$;

create or replace function public.month_end(p date) returns date
language sql immutable set search_path = public as $$
  select (date_trunc('month', p) + interval '1 month - 1 day')::date;
$$;

-- Primer mes del registro (mes de la fecha de inicio).
create or replace function public.first_period() returns date
language sql stable security definer set search_path = public as $$
  select date_trunc('month', coalesce((select (value #>> '{}')::date from public.settings where key = 'fecha_inicio'),
                                      '2027-01-01'::date))::date;
$$;

-- ---------------------------------------------------------------------
-- Cierres mensuales
-- ---------------------------------------------------------------------
create type public.closing_status as enum ('en_curso', 'cerrado', 'reabierto');

create table public.monthly_closings (
  id            uuid primary key default gen_random_uuid(),
  period        date not null check (period = date_trunc('month', period)::date),
  status        public.closing_status not null default 'en_curso',
  -- Pasos revisados: {"facturas_cobros": {"by": uuid, "at": ts, "note": text}, ...}
  steps         jsonb not null default '{}'::jsonb,
  -- Reserva confirmada por moneda: {"ARS": {"opening", "result", "available", "proposed", "amount", "note"}, ...}
  reserve       jsonb,
  -- Informe congelado al cerrar (ver period_report)
  snapshot      jsonb,
  notes         text,
  started_by    uuid not null references auth.users (id),
  started_at    timestamptz not null default now(),
  closed_by     uuid references auth.users (id),
  closed_at     timestamptz,
  reopened_by   uuid references auth.users (id),
  reopened_at   timestamptz,
  reopen_reason text,
  check (status <> 'cerrado' or (snapshot is not null and closed_at is not null and reserve is not null)),
  check (status <> 'reabierto' or (reopened_at is not null and reopen_reason is not null))
);
-- Un solo cierre vigente por mes (los reabiertos quedan como historial).
create unique index monthly_closings_one_per_period on public.monthly_closings (period) where status <> 'reabierto';
create index monthly_closings_period_idx on public.monthly_closings (period desc);

-- Lo cerrado es inmutable: sólo puede pasar a "reabierto" (con motivo).
create or replace function public.protect_closing() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Los cierres no se borran: se reabren y queda el historial';
  end if;
  if new.period <> old.period or new.started_by <> old.started_by or new.started_at <> old.started_at then
    raise exception 'No se puede cambiar el período de un cierre';
  end if;
  if old.status = 'reabierto' then
    raise exception 'El cierre de % fue reabierto y queda como historial', to_char(old.period, 'MM/YYYY');
  end if;
  if old.status = 'cerrado' then
    if new.status <> 'reabierto'
       or new.snapshot is distinct from old.snapshot or new.reserve is distinct from old.reserve
       or new.steps is distinct from old.steps or new.closed_at is distinct from old.closed_at
       or new.closed_by is distinct from old.closed_by then
      raise exception 'El período % está cerrado: para corregirlo, reabrilo', to_char(old.period, 'MM/YYYY');
    end if;
  end if;
  return new;
end;
$$;
create trigger monthly_closings_protect before update or delete on public.monthly_closings
  for each row execute function public.protect_closing();

-- ---------------------------------------------------------------------
-- Ajustes posteriores al cierre: asientos con fecha dentro (o antes) de
-- un período ya cerrado, cargados después del cierre.
-- ---------------------------------------------------------------------
create table public.period_adjustments (
  id           bigint generated always as identity primary key,
  closing_id   uuid not null references public.monthly_closings (id),
  entry_id     uuid not null unique references public.journal_entries (id),
  operation_id uuid not null references public.operations (id),
  entry_date   date not null,
  created_by   uuid references auth.users (id) default auth.uid(),
  created_at   timestamptz not null default now(),
  reviewed_by  uuid references auth.users (id),
  reviewed_at  timestamptz,
  review_note  text
);
create index period_adjustments_closing_idx on public.period_adjustments (closing_id);

create or replace function public.protect_adjustment() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Los ajustes posteriores al cierre no se borran'; end if;
  if new.closing_id <> old.closing_id or new.entry_id <> old.entry_id or new.operation_id <> old.operation_id
     or new.entry_date <> old.entry_date or new.created_at <> old.created_at
     or new.created_by is distinct from old.created_by then
    raise exception 'Un ajuste posterior al cierre sólo se marca como revisado';
  end if;
  if old.reviewed_at is not null then raise exception 'El ajuste ya fue revisado'; end if;
  return new;
end;
$$;
create trigger period_adjustments_protect before update or delete on public.period_adjustments
  for each row execute function public.protect_adjustment();

-- Detecta el asiento que afecta un período cerrado y lo registra contra el
-- primer cierre afectado (el del mes del asiento, o el primero si es anterior).
create or replace function public.track_closed_period_entry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.period_adjustments (closing_id, entry_id, operation_id, entry_date, created_by)
  select c.id, new.id, new.operation_id, new.entry_date, auth.uid()
    from public.monthly_closings c
   where c.status = 'cerrado' and public.month_end(c.period) >= new.entry_date
   order by c.period
   limit 1;
  return null;
end;
$$;
create trigger journal_entries_track_closed after insert on public.journal_entries
  for each row execute function public.track_closed_period_entry();

-- ---------------------------------------------------------------------
-- Líneas del libro mayor con su contexto. kind_eff: para una reversión,
-- el tipo de la operación revertida (así una anulación neta su origen).
-- ---------------------------------------------------------------------
create view public.v_ledger_lines with (security_invoker = true) as
select l.id, l.entry_id, e.entry_date, e.created_at as posted_at, e.operation_id,
       o.number as operation_number, o.kind::text as kind, coalesce(orig.kind, o.kind)::text as kind_eff,
       o.status, o.description,
       coalesce(o.project_id, ob.project_id) as project_id, o.obligation_id, o.invoice_id,
       la.id as ledger_account_id, la.name as ledger_name, la.kind as ledger_kind, la.role,
       la.account_id, la.partner_id as ledger_partner_id, la.category_id,
       l.currency, l.debit, l.credit
  from public.journal_lines l
  join public.journal_entries e on e.id = l.entry_id
  join public.operations o on o.id = e.operation_id
  left join public.operations orig on orig.id = o.reverses_id
  left join public.obligations ob on ob.id = o.obligation_id
  join public.ledger_accounts la on la.id = l.ledger_account_id;

create view public.v_period_adjustments with (security_invoker = true) as
select a.*, c.period as closing_period, o.number as operation_number, o.kind::text as kind, o.description,
       o.status as operation_status, e.created_at as posted_at,
       coalesce((select jsonb_object_agg(x.currency, x.cash)
                   from (select ll.currency, sum(ll.debit - ll.credit) as cash
                           from public.journal_lines ll join public.ledger_accounts la on la.id = ll.ledger_account_id
                          where ll.entry_id = a.entry_id and la.role = 'fondos' group by ll.currency) x), '{}'::jsonb) as cash_effect,
       coalesce((select jsonb_object_agg(x.currency, x.result)
                   from (select ll.currency,
                                sum(ll.credit - ll.debit) as result  -- ingresos suman, gastos restan
                           from public.journal_lines ll join public.ledger_accounts la on la.id = ll.ledger_account_id
                          where ll.entry_id = a.entry_id and la.kind in ('ingreso', 'gasto') group by ll.currency) x), '{}'::jsonb) as result_effect
  from public.period_adjustments a
  join public.monthly_closings c on c.id = a.closing_id
  join public.operations o on o.id = a.operation_id
  join public.journal_entries e on e.id = a.entry_id;

-- =====================================================================
-- Cálculos del período
-- =====================================================================

-- Cuentas que cuentan para un período: activas o con movimientos hasta el fin.
create or replace function public.period_accounts(p_end date)
returns table (account_id uuid, name text, bank text, currency char(3), partner_id uuid, partner_name text,
               ledger_account_id uuid, active boolean)
language sql stable security definer set search_path = public as $$
  select a.id, a.name, a.bank, a.currency, a.partner_id, p.name, la.id, a.active
    from public.accounts a
    join public.ledger_accounts la on la.account_id = a.id and la.role = 'fondos'
    left join public.partners p on p.id = a.partner_id
   where a.active or exists (select 1 from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
                              where l.ledger_account_id = la.id and e.entry_date <= p_end)
   order by p.name nulls last, a.name;
$$;

-- Resultado del período (ingresos − gastos devengados en el libro mayor), por moneda.
create or replace function public.period_result(p_start date, p_end date)
returns table (currency char(3), income numeric, expenses numeric, result numeric)
language sql stable security definer set search_path = public as $$
  select c.cur,
         coalesce(sum(l.credit - l.debit) filter (where l.ledger_kind = 'ingreso'), 0)::numeric(15,2),
         coalesce(sum(l.debit - l.credit) filter (where l.ledger_kind = 'gasto'), 0)::numeric(15,2),
         (coalesce(sum(l.credit - l.debit) filter (where l.ledger_kind = 'ingreso'), 0)
          - coalesce(sum(l.debit - l.credit) filter (where l.ledger_kind = 'gasto'), 0))::numeric(15,2)
    from (values ('ARS'::char(3)), ('USD'::char(3))) c(cur)
    left join public.v_ledger_lines l on l.currency = c.cur and l.entry_date between p_start and p_end
                                      and l.ledger_kind in ('ingreso', 'gasto')
   group by c.cur;
$$;

-- Caja al fin de un día, por moneda (suma de fondos del libro mayor).
create or replace function public.cash_as_of(p_date date)
returns table (currency char(3), cash numeric)
language sql stable security definer set search_path = public as $$
  select c.cur, coalesce(sum(l.debit - l.credit), 0)::numeric(15,2)
    from (values ('ARS'::char(3)), ('USD'::char(3))) c(cur)
    left join public.v_ledger_lines l on l.currency = c.cur and l.role = 'fondos' and l.entry_date <= p_date
   group by c.cur;
$$;

-- Compromisos pendientes al fin de un día, por moneda: compromisos no
-- anulados (importe − pagos confirmados hasta esa fecha) más reintegros y
-- préstamos de socios según el libro mayor. Mismo criterio que Inicio.
create or replace function public.obligations_as_of(p_date date)
returns table (obligation_id uuid, number bigint, kind text, description text, partner_name text, vendor_name text,
               project_name text, currency char(3), amount numeric, paid numeric, pending numeric, due_date date,
               overdue boolean)
language sql stable security definer set search_path = public as $$
  select o.id, o.number, o.kind::text, o.description, pa.name, v.name, pr.name, o.currency, o.amount, x.paid,
         greatest(o.amount - x.paid, 0)::numeric(15,2), o.due_date,
         (o.due_date is not null and o.due_date <= p_date)
    from public.obligations o
    left join public.partners pa on pa.id = o.partner_id
    left join public.vendors v on v.id = o.vendor_id
    left join public.projects pr on pr.id = o.project_id
    left join public.shoot_days s on s.id = o.shoot_day_id
    cross join lateral (
      select coalesce(sum(op.amount), 0)::numeric(15,2) as paid
        from public.operations op
       where op.obligation_id = o.id and op.status::text = 'confirmado' and op.effective_date <= p_date
         and op.kind::text in ('egreso', 'gasto_bolsillo', 'pago_remuneracion')) x
   where o.voided_at is null and o.amount is not null
     and case o.kind::text
           when 'sueldo' then o.period <= p_date
           when 'adicional_rodaje' then s.shoot_date <= p_date
           else o.created_at::date <= p_date or o.due_date <= p_date
         end
     and o.amount - x.paid > 0
   order by o.due_date nulls last, o.number;
$$;

create or replace function public.partner_liabilities_as_of(p_date date)
returns table (partner_id uuid, partner_name text, currency char(3), salaries numeric, extras numeric,
               reimbursements numeric, loans numeric)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, c.cur,
         coalesce(sum(l.credit - l.debit) filter (where l.role = 'sueldos_por_pagar'), 0)::numeric(15,2),
         coalesce(sum(l.credit - l.debit) filter (where l.role = 'adicionales_por_pagar'), 0)::numeric(15,2),
         coalesce(sum(l.credit - l.debit) filter (where l.role = 'reintegros_por_pagar'), 0)::numeric(15,2),
         coalesce(sum(l.credit - l.debit) filter (where l.role = 'prestamos_socio'), 0)::numeric(15,2)
    from public.partners p
    cross join (values ('ARS'::char(3)), ('USD'::char(3))) c(cur)
    left join public.v_ledger_lines l on l.ledger_partner_id = p.id and l.currency = c.cur and l.entry_date <= p_date
                                      and l.role in ('sueldos_por_pagar', 'adicionales_por_pagar', 'reintegros_por_pagar', 'prestamos_socio')
   group by p.id, p.name, c.cur
   order by p.name, c.cur;
$$;

-- Reserva del último cierre vigente anterior a un período, por moneda.
create or replace function public.reserve_before(p_period date, p_currency char(3)) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select (c.reserve -> p_currency ->> 'amount')::numeric
                     from public.monthly_closings c
                    where c.status = 'cerrado' and c.period < date_trunc('month', p_period)::date
                    order by c.period desc limit 1), 0)::numeric(15,2);
$$;

-- Propuesta de reserva al cierre de un período, por moneda:
--   propuesta = mín(máx(reserva anterior + resultado del mes, 0), máx(disponible, 0))
--   disponible = caja al cierre − compromisos pendientes al cierre
create or replace function public.reserve_proposal(p_period date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  st date := date_trunc('month', p_period)::date;
  en date := public.month_end(p_period);
  out jsonb := '{}'::jsonb;
  cur char(3);
  v_open numeric; v_res numeric; v_cash numeric; v_comm numeric; v_avail numeric;
begin
  perform public.require('member');
  foreach cur in array array['ARS', 'USD']::char(3)[] loop
    v_open := public.reserve_before(st, cur);
    select result into v_res from public.period_result(st, en) where currency = cur;
    select cash into v_cash from public.cash_as_of(en) where currency = cur;
    select coalesce(sum(pending), 0) into v_comm from public.obligations_as_of(en) where currency = cur;
    v_comm := v_comm + coalesce((select sum(reimbursements + loans) from public.partner_liabilities_as_of(en) where currency = cur), 0);
    v_avail := v_cash - v_comm;
    out := out || jsonb_build_object(cur, jsonb_build_object(
      'opening', v_open, 'result', v_res, 'cash', v_cash, 'commitments', v_comm, 'available', v_avail,
      'proposed', least(greatest(v_open + v_res, 0), greatest(v_avail, 0))::numeric(15,2)));
  end loop;
  return out;
end;
$$;

-- Cuentas a conciliar al cierre y su situación: la última conciliación con
-- fecha igual al fin del período y la diferencia contra el saldo de HOY a esa fecha.
create or replace function public.period_reconciliation(p_period date)
returns table (account_id uuid, name text, currency char(3), partner_name text, computed numeric,
               reconciliation_id uuid, bank_balance numeric, difference numeric, note text, reconciled_by uuid,
               reconciled_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.account_id, a.name, a.currency, a.partner_name,
         public.account_balance(a.account_id, public.month_end(p_period)),
         r.id, r.bank_balance,
         case when r.id is not null then (r.bank_balance - public.account_balance(a.account_id, public.month_end(p_period)))::numeric(15,2) end,
         r.note, r.created_by, r.created_at
    from public.period_accounts(public.month_end(p_period)) a
    left join lateral (
      select rr.* from public.reconciliations rr
       where rr.account_id = a.account_id and rr.as_of = public.month_end(p_period)
       order by rr.created_at desc limit 1) r on true
   where public.is_member();
$$;

-- =====================================================================
-- Informe del período. Es el mismo cálculo para la vista previa y para el
-- informe congelado al cerrar. Todos los importes salen del libro mayor
-- (saldos, flujos y resultado) o de los compromisos y facturas.
-- =====================================================================
create or replace function public.period_report(p_period date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  st date := date_trunc('month', p_period)::date;
  en date := public.month_end(p_period);
  prev public.monthly_closings;
  cur_closing public.monthly_closings;
  j_accounts jsonb; j_cash jsonb; j_flows jsonb; j_ie jsonb; j_partners jsonb; j_projects jsonb;
  j_obligations jsonb; j_receivables jsonb; j_reserve jsonb; j_checks jsonb; j_adjust jsonb;
  j_invoices jsonb; n_pending int; unbalanced int;
begin
  perform public.require('member');
  select * into prev from public.monthly_closings where period = (st - interval '1 month')::date and status = 'cerrado';
  select * into cur_closing from public.monthly_closings where period = st and status <> 'reabierto';

  -- Cuentas: saldo inicial (recalculado y según el cierre anterior), entradas, salidas, saldo final y banco.
  select coalesce(jsonb_agg(jsonb_build_object(
           'account_id', a.account_id, 'name', a.name, 'bank', a.bank, 'currency', a.currency,
           'partner_id', a.partner_id, 'partner_name', a.partner_name,
           'opening', b.opening, 'opening_closed', (pa ->> 'closing')::numeric,
           'inflows', b.inflows, 'outflows', b.outflows, 'closing', b.closing,
           'bank_balance', r.bank_balance, 'difference', r.difference, 'reconciliation_note', r.note,
           'reconciled', r.reconciliation_id is not null)
         order by a.partner_name nulls last, a.name), '[]'::jsonb)
    into j_accounts
    from public.period_accounts(en) a
    cross join lateral (
      select coalesce(sum(l.debit - l.credit) filter (where l.entry_date < st), 0)::numeric(15,2) as opening,
             coalesce(sum(l.debit) filter (where l.entry_date between st and en), 0)::numeric(15,2) as inflows,
             coalesce(sum(l.credit) filter (where l.entry_date between st and en), 0)::numeric(15,2) as outflows,
             coalesce(sum(l.debit - l.credit) filter (where l.entry_date <= en), 0)::numeric(15,2) as closing
        from public.v_ledger_lines l where l.ledger_account_id = a.ledger_account_id) b
    left join public.period_reconciliation(st) r on r.account_id = a.account_id
    left join lateral (
      select x from jsonb_array_elements(coalesce(prev.snapshot -> 'accounts', '[]'::jsonb)) x
       where x ->> 'account_id' = a.account_id::text limit 1) pa(pa) on true;

  -- Caja por moneda.
  select coalesce(jsonb_agg(t.obj order by t.cur), '[]'::jsonb) into j_cash
    from (
      select c.cur, jsonb_build_object(
               'currency', c.cur,
               'opening', coalesce(sum((x ->> 'opening')::numeric), 0),
               'opening_closed', case when prev.id is null then null
                                      else coalesce((select (y ->> 'closing')::numeric from jsonb_array_elements(prev.snapshot -> 'cash') y
                                                      where y ->> 'currency' = c.cur), 0) end,
               'inflows', coalesce(sum((x ->> 'inflows')::numeric), 0),
               'outflows', coalesce(sum((x ->> 'outflows')::numeric), 0),
               'closing', coalesce(sum((x ->> 'closing')::numeric), 0),
               'bank_total', sum((x ->> 'bank_balance')::numeric),
               'accounts', count(x)) as obj
        from (values ('ARS'::char(3)), ('USD'::char(3))) c(cur)
        left join jsonb_array_elements(j_accounts) x on x ->> 'currency' = c.cur
       group by c.cur) t;

  -- Flujo de caja del período por tipo de operación (neto de anulaciones).
  select coalesce(jsonb_agg(jsonb_build_object('currency', f.currency, 'kind', f.kind_eff,
                                               'inflows', f.inflows, 'outflows', f.outflows, 'net', f.net)
                            order by f.currency, f.net desc), '[]'::jsonb)
    into j_flows
    from (select l.currency, l.kind_eff,
                 sum(l.debit)::numeric(15,2) as inflows, sum(l.credit)::numeric(15,2) as outflows,
                 sum(l.debit - l.credit)::numeric(15,2) as net
            from public.v_ledger_lines l
           where l.role = 'fondos' and l.entry_date between st and en
           group by l.currency, l.kind_eff) f;

  -- Ingresos y gastos devengados por categoría (libro mayor).
  select coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'type', g.ledger_kind, 'name', g.ledger_name,
                                               'category_id', g.category_id, 'amount', g.amount)
                            order by g.currency, g.ledger_kind desc, g.amount desc), '[]'::jsonb)
    into j_ie
    from (select l.currency, l.ledger_kind::text as ledger_kind, l.ledger_name, l.category_id,
                 sum(case when l.ledger_kind = 'ingreso' then l.credit - l.debit else l.debit - l.credit end)::numeric(15,2) as amount
            from public.v_ledger_lines l
           where l.ledger_kind in ('ingreso', 'gasto') and l.entry_date between st and en
           group by l.currency, l.ledger_kind, l.ledger_name, l.category_id
          having sum(l.debit) <> 0 or sum(l.credit) <> 0) g;

  -- Por socio: fondos en custodia, facturas emitidas, cobros recibidos,
  -- sueldos y adicionales del mes y lo que Meraki le debe al cierre.
  select coalesce(jsonb_agg(jsonb_build_object(
           'partner_id', p.id, 'name', p.name, 'currency', c.cur,
           'custody_opening', coalesce((select sum((x ->> 'opening')::numeric) from jsonb_array_elements(j_accounts) x
                                         where x ->> 'partner_id' = p.id::text and x ->> 'currency' = c.cur), 0),
           'custody_closing', coalesce((select sum((x ->> 'closing')::numeric) from jsonb_array_elements(j_accounts) x
                                         where x ->> 'partner_id' = p.id::text and x ->> 'currency' = c.cur), 0),
           'invoiced', coalesce((select sum(case when l.kind_eff = 'factura' then l.debit - l.credit else 0 end)
                                   from public.v_ledger_lines l join public.operations o on o.id = l.operation_id
                                  where l.role = 'cuentas_por_cobrar' and l.currency = c.cur and l.entry_date between st and en
                                    and o.partner_id = p.id), 0),
           'collected', coalesce((select sum(l.debit - l.credit) from public.v_ledger_lines l join public.accounts a on a.id = l.account_id
                                   where l.role = 'fondos' and l.kind_eff in ('cobro', 'ingreso') and a.partner_id = p.id
                                     and l.currency = c.cur and l.entry_date between st and en), 0),
           'salary_accrued', coalesce(m.salary_accrued, 0), 'salary_paid', coalesce(m.salary_paid, 0),
           'extras_accrued', coalesce(m.extras_accrued, 0), 'extras_paid', coalesce(m.extras_paid, 0),
           'reimbursements_paid', coalesce(m.reimb_paid, 0), 'out_of_pocket', coalesce(m.out_of_pocket, 0),
           'owed_salaries', pl.salaries, 'owed_extras', pl.extras, 'owed_reimbursements', pl.reimbursements,
           'owed_loans', pl.loans,
           'owed_total', (pl.salaries + pl.extras + pl.reimbursements + pl.loans)::numeric(15,2))
         order by p.name, c.cur), '[]'::jsonb)
    into j_partners
    from public.partners p
    cross join (values ('ARS'::char(3)), ('USD'::char(3))) c(cur)
    join public.partner_liabilities_as_of(en) pl on pl.partner_id = p.id and pl.currency = c.cur
    left join lateral (
      select sum(l.credit - l.debit) filter (where l.role = 'sueldos_por_pagar' and l.kind_eff = 'remuneracion') as salary_accrued,
             sum(l.debit - l.credit) filter (where l.role = 'sueldos_por_pagar' and l.kind_eff = 'pago_remuneracion') as salary_paid,
             sum(l.credit - l.debit) filter (where l.role = 'adicionales_por_pagar' and l.kind_eff = 'remuneracion') as extras_accrued,
             sum(l.debit - l.credit) filter (where l.role = 'adicionales_por_pagar' and l.kind_eff = 'pago_remuneracion') as extras_paid,
             sum(l.debit - l.credit) filter (where l.role = 'reintegros_por_pagar' and l.kind_eff = 'reintegro') as reimb_paid,
             sum(l.credit - l.debit) filter (where l.role = 'reintegros_por_pagar' and l.kind_eff = 'gasto_bolsillo') as out_of_pocket
        from public.v_ledger_lines l
       where l.ledger_partner_id = p.id and l.currency = c.cur and l.entry_date between st and en) m on true
   where c.cur = 'ARS'
      or exists (select 1 from jsonb_array_elements(j_accounts) x where x ->> 'partner_id' = p.id::text and x ->> 'currency' = c.cur)
      or pl.salaries <> 0 or pl.extras <> 0 or pl.reimbursements <> 0 or pl.loans <> 0;

  -- Por proyecto (en cada moneda): facturado, cobrado y costos del mes y
  -- acumulados al cierre; resultado preliminar = facturado − costos directos
  -- imputados − adicionales de rodaje. No incluye gastos generales.
  select coalesce(jsonb_agg(jsonb_build_object(
           'project_id', q.project_id, 'number', pr.number, 'name', pr.name, 'client', cl.name, 'status', pr.status,
           'currency', q.currency,
           'invoiced_period', q.inv_p, 'collected_period', q.col_p, 'costs_period', q.cost_p, 'extras_period', q.ext_p,
           'invoiced_total', q.inv_t, 'collected_total', q.col_t, 'costs_total', q.cost_t, 'extras_total', q.ext_t,
           'receivable', (q.inv_t - q.col_t)::numeric(15,2),
           'result_prelim', (q.inv_t - q.cost_t - q.ext_t)::numeric(15,2))
         order by pr.number desc, q.currency), '[]'::jsonb)
    into j_projects
    from (select l.project_id, l.currency,
                 coalesce(sum(l.debit - l.credit) filter (where l.role = 'cuentas_por_cobrar' and l.kind_eff = 'factura' and l.entry_date >= st), 0)::numeric(15,2) as inv_p,
                 coalesce(sum(l.credit - l.debit) filter (where l.role = 'cuentas_por_cobrar' and l.kind_eff = 'cobro' and l.entry_date >= st), 0)::numeric(15,2) as col_p,
                 coalesce(sum(l.debit - l.credit) filter (where l.ledger_kind = 'gasto' and l.kind_eff <> 'remuneracion' and l.entry_date >= st), 0)::numeric(15,2) as cost_p,
                 coalesce(sum(l.debit - l.credit) filter (where l.ledger_kind = 'gasto' and l.kind_eff = 'remuneracion' and l.entry_date >= st), 0)::numeric(15,2) as ext_p,
                 coalesce(sum(l.debit - l.credit) filter (where l.role = 'cuentas_por_cobrar' and l.kind_eff = 'factura'), 0)::numeric(15,2) as inv_t,
                 coalesce(sum(l.credit - l.debit) filter (where l.role = 'cuentas_por_cobrar' and l.kind_eff = 'cobro'), 0)::numeric(15,2) as col_t,
                 coalesce(sum(l.debit - l.credit) filter (where l.ledger_kind = 'gasto' and l.kind_eff <> 'remuneracion'), 0)::numeric(15,2) as cost_t,
                 coalesce(sum(l.debit - l.credit) filter (where l.ledger_kind = 'gasto' and l.kind_eff = 'remuneracion'), 0)::numeric(15,2) as ext_t,
                 bool_or(l.entry_date >= st) as active_in_period
            from public.v_ledger_lines l
           where l.project_id is not null and l.entry_date <= en
             and (l.role = 'cuentas_por_cobrar' or l.ledger_kind = 'gasto')
           group by l.project_id, l.currency) q
    join public.projects pr on pr.id = q.project_id
    join public.clients cl on cl.id = pr.client_id
   where q.active_in_period or q.inv_t - q.col_t <> 0 or pr.status = 'en_curso';

  -- Compromisos pendientes al cierre (con su detalle).
  select coalesce(jsonb_agg(to_jsonb(o) order by o.due_date nulls last, o.number), '[]'::jsonb)
    into j_obligations
    from public.obligations_as_of(en) o;

  -- Facturas por cobrar al cierre: emitidas hasta el fin, no anuladas, con
  -- lo cobrado hasta esa fecha.
  select coalesce(jsonb_agg(jsonb_build_object(
           'invoice_id', i.id, 'number', i.number, 'client', cl.name, 'project', pr.name, 'issuer', pa.name,
           'issue_date', i.issue_date, 'due_date', i.due_date, 'currency', i.currency, 'amount', i.amount,
           'collected', x.collected, 'outstanding', (i.amount - x.collected)::numeric(15,2),
           'days_overdue', greatest(en - coalesce(i.due_date, i.issue_date), 0))
         order by cl.name, i.issue_date), '[]'::jsonb)
    into j_receivables
    from public.invoices i
    join public.operations o on o.id = i.operation_id and o.status <> 'anulado'
    join public.projects pr on pr.id = i.project_id
    join public.clients cl on cl.id = pr.client_id
    join public.partners pa on pa.id = i.issuer_partner_id
    cross join lateral (
      select coalesce(sum(c.amount), 0)::numeric(15,2) as collected from public.operations c
       where c.invoice_id = i.id and c.kind = 'cobro' and c.status = 'confirmado' and c.effective_date <= en) x
   where i.issue_date <= en and i.amount - x.collected > 0;

  -- Facturas emitidas en el mes (vigentes).
  select coalesce(jsonb_agg(jsonb_build_object(
           'number', i.number, 'client', cl.name, 'project', pr.name, 'issuer', pa.name, 'issue_date', i.issue_date,
           'currency', i.currency, 'amount', i.amount, 'voided', o.status = 'anulado') order by i.issue_date, i.number), '[]'::jsonb)
    into j_invoices
    from public.invoices i
    join public.operations o on o.id = i.operation_id
    join public.projects pr on pr.id = i.project_id
    join public.clients cl on cl.id = pr.client_id
    join public.partners pa on pa.id = i.issuer_partner_id
   where i.issue_date between st and en;

  -- Reserva: la confirmada en el cierre (si existe) y la propuesta.
  j_reserve := jsonb_build_object('proposal', public.reserve_proposal(st), 'confirmed', cur_closing.reserve);

  -- Ajustes posteriores al cierre de ESTE período (si está cerrado).
  select coalesce(jsonb_agg(jsonb_build_object(
           'operation_number', a.operation_number, 'operation_id', a.operation_id, 'kind', a.kind, 'description', a.description,
           'entry_date', a.entry_date, 'posted_at', a.posted_at, 'cash_effect', a.cash_effect, 'result_effect', a.result_effect,
           'reviewed', a.reviewed_at is not null, 'review_note', a.review_note) order by a.id), '[]'::jsonb)
    into j_adjust
    from public.v_period_adjustments a
   where a.closing_id = cur_closing.id;

  select count(*) into n_pending from public.operations
   where status in ('borrador', 'pendiente') and effective_date between st and en;
  select count(*) into unbalanced from (
    select 1 from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
     where e.entry_date <= en group by l.entry_id, l.currency having sum(l.debit) <> sum(l.credit)) z;

  -- Verificaciones: caja inicial + entradas − salidas = caja final, flujo por
  -- tipo = variación de caja y asientos equilibrados.
  select jsonb_build_object(
           'cash_identity', bool_and(((x ->> 'opening')::numeric + (x ->> 'inflows')::numeric - (x ->> 'outflows')::numeric)
                                      = (x ->> 'closing')::numeric),
           'flows_match', bool_and(coalesce((select sum((f ->> 'net')::numeric) from jsonb_array_elements(j_flows) f
                                              where f ->> 'currency' = x ->> 'currency'), 0)
                                   = (x ->> 'closing')::numeric - (x ->> 'opening')::numeric),
           'ledger_balanced', unbalanced = 0,
           'pending_operations', n_pending)
    into j_checks
    from jsonb_array_elements(j_cash) x;

  return jsonb_build_object(
    'version', 1,
    'period', st, 'start', st, 'end', en,
    'generated_at', now(), 'generated_by', auth.uid(),
    'previous_closing', case when prev.id is null then null
                             else jsonb_build_object('id', prev.id, 'closed_at', prev.closed_at) end,
    'accounts', j_accounts,
    'cash', j_cash,
    'flows', j_flows,
    'income_expense', j_ie,
    'result', (select coalesce(jsonb_agg(to_jsonb(r) order by r.currency), '[]'::jsonb) from public.period_result(st, en) r),
    'partners', j_partners,
    'projects', j_projects,
    'invoices', j_invoices,
    'receivables', j_receivables,
    'obligations', j_obligations,
    'partner_liabilities', (select coalesce(jsonb_agg(to_jsonb(pl)), '[]'::jsonb) from public.partner_liabilities_as_of(en) pl
                             where pl.salaries <> 0 or pl.extras <> 0 or pl.reimbursements <> 0 or pl.loans <> 0),
    'reserve', j_reserve,
    'adjustments', j_adjust,
    'checks', j_checks);
end;
$$;

-- =====================================================================
-- API: cierre guiado
-- Pasos (el 10 es cerrar):
--   1 facturas_cobros     Revisar facturas emitidas y cobros registrados
--   2 gastos_proveedores  Revisar gastos y proveedores
--   3 saldos_reales       Confirmar saldos reales de las cuentas
--   4 diferencias         Resolver diferencias de conciliación
--   5 sueldos_adicionales Revisar sueldos y adicionales
--   6 cuotas_compromisos  Revisar cuotas y compromisos pendientes
--   7 por_cobrar          Revisar facturas por cobrar
--   8 caja_reserva        Confirmar saldo de caja y reserva
--   9 informe             Generar el informe del período
-- =====================================================================
create or replace function public.closing_steps() returns text[]
language sql immutable set search_path = public as $$
  select array['facturas_cobros', 'gastos_proveedores', 'saldos_reales', 'diferencias', 'sueldos_adicionales',
               'cuotas_compromisos', 'por_cobrar', 'caja_reserva', 'informe'];
$$;

create or replace function public.check_period_closable(p_period date) returns void
language plpgsql stable security definer set search_path = public as $$
declare st date := date_trunc('month', p_period)::date;
begin
  if st < public.first_period() then
    raise exception 'El registro empieza en %: no hay nada que cerrar antes', to_char(public.first_period(), 'MM/YYYY');
  end if;
  if public.month_end(st) >= public.today_ar() then
    raise exception 'El mes % todavía no terminó', to_char(st, 'MM/YYYY');
  end if;
end;
$$;

-- Inicia (o devuelve) el cierre de un mes ya terminado.
create or replace function public.start_closing(p_period date) returns uuid
language plpgsql security definer set search_path = public as $$
declare st date := date_trunc('month', p_period)::date; v uuid;
begin
  perform public.require('cerrar_periodos');
  if p_period is null then raise exception 'Indicá el mes'; end if;
  perform public.check_period_closable(st);
  select id into v from public.monthly_closings where period = st and status <> 'reabierto';
  if v is not null then return v; end if;
  insert into public.monthly_closings (period, started_by) values (st, auth.uid()) returning id into v;
  return v;
end;
$$;

-- Cuentas sin conciliar al fin del período (para los pasos 3 y 10).
create or replace function public.unreconciled_accounts(p_period date) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(r.name, ', ' order by r.name) from public.period_reconciliation(p_period) r
   where r.reconciliation_id is null;
$$;

-- Marca un paso como revisado (con nota opcional). Valida lo verificable:
--   3: todas las cuentas tienen el saldo real informado al último día del mes.
--   4: sin diferencias, o con una nota que explique las que quedan.
--   9: requiere los pasos 1 a 8.
create or replace function public.mark_closing_step(p_closing_id uuid, p_step text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  c public.monthly_closings;
  missing text;
  diffs text;
  s text;
begin
  perform public.require('cerrar_periodos');
  select * into c from public.monthly_closings where id = p_closing_id for update;
  if not found then raise exception 'Cierre inexistente'; end if;
  if c.status <> 'en_curso' then raise exception 'El cierre de % no está en curso', to_char(c.period, 'MM/YYYY'); end if;
  if p_step is null or not (p_step = any (public.closing_steps())) then raise exception 'Paso inválido'; end if;
  if p_step = 'caja_reserva' then raise exception 'La reserva se confirma con su importe'; end if;

  if p_step = 'saldos_reales' then
    missing := public.unreconciled_accounts(c.period);
    if missing is not null then
      raise exception 'Falta informar el saldo real al % de: %', to_char(public.month_end(c.period), 'DD/MM/YYYY'), missing;
    end if;
  elsif p_step = 'diferencias' then
    missing := public.unreconciled_accounts(c.period);
    if missing is not null then raise exception 'Primero informá los saldos reales de: %', missing; end if;
    select string_agg(r.name || ' (' || r.difference || ' ' || r.currency || ')', ', ') into diffs
      from public.period_reconciliation(c.period) r where r.difference <> 0;
    if diffs is not null and length(coalesce(trim(p_note), '')) < 3 then
      raise exception 'Quedan diferencias sin ajustar: %. Ajustalas o explicá en la nota por qué quedan', diffs;
    end if;
  elsif p_step = 'informe' then
    foreach s in array public.closing_steps() loop
      exit when s = 'informe';
      if not (c.steps ? s) then raise exception 'Antes de generar el informe completá los pasos anteriores'; end if;
    end loop;
  end if;

  update public.monthly_closings
     set steps = steps || jsonb_build_object(p_step, jsonb_build_object('by', auth.uid(), 'at', now(),
                                                                       'note', nullif(trim(p_note), '')))
   where id = c.id;
end;
$$;

-- Desmarca un paso (por ejemplo, si cambió algo después de revisarlo).
create or replace function public.unmark_closing_step(p_closing_id uuid, p_step text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.monthly_closings;
begin
  perform public.require('cerrar_periodos');
  select * into c from public.monthly_closings where id = p_closing_id for update;
  if not found then raise exception 'Cierre inexistente'; end if;
  if c.status <> 'en_curso' then raise exception 'El cierre no está en curso'; end if;
  update public.monthly_closings
     set steps = steps - p_step - case when p_step <> 'informe' then 'informe' else '' end,
         reserve = case when p_step = 'caja_reserva' then null else reserve end
   where id = c.id;
end;
$$;

-- Paso 8: confirma la caja y la reserva acumulada por moneda. Si el importe
-- difiere de la propuesta hace falta una nota. Nunca supera la caja.
create or replace function public.set_closing_reserve(p_closing_id uuid, p_ars numeric, p_usd numeric default null,
                                                      p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  c public.monthly_closings;
  prop jsonb;
  cur char(3);
  amt numeric;
  out jsonb := '{}'::jsonb;
  differs boolean := false;
begin
  perform public.require('cerrar_periodos');
  select * into c from public.monthly_closings where id = p_closing_id for update;
  if not found then raise exception 'Cierre inexistente'; end if;
  if c.status <> 'en_curso' then raise exception 'El cierre no está en curso'; end if;
  prop := public.reserve_proposal(c.period);
  foreach cur in array array['ARS', 'USD']::char(3)[] loop
    amt := case when cur = 'ARS' then p_ars else p_usd end;
    amt := coalesce(amt, (prop -> cur ->> 'proposed')::numeric);
    if amt < 0 or round(amt, 2) <> amt then raise exception 'La reserva en % debe ser cero o positiva, con hasta dos decimales', cur; end if;
    if amt > greatest((prop -> cur ->> 'cash')::numeric, 0) then
      raise exception 'La reserva en % (%) no puede superar la caja al cierre (%): es parte de esa caja, no dinero adicional',
        cur, amt, (prop -> cur ->> 'cash')::numeric;
    end if;
    if amt <> (prop -> cur ->> 'proposed')::numeric then differs := true; end if;
    out := out || jsonb_build_object(cur, (prop -> cur) || jsonb_build_object('amount', amt::numeric(15,2)));
  end loop;
  if differs and length(coalesce(trim(p_note), '')) < 3 then
    raise exception 'La reserva difiere de la propuesta: explicá el motivo en la nota';
  end if;
  update public.monthly_closings
     set reserve = out || jsonb_build_object('note', nullif(trim(p_note), ''), 'by', auth.uid(), 'at', now()),
         steps = steps || jsonb_build_object('caja_reserva', jsonb_build_object('by', auth.uid(), 'at', now(),
                                                                               'note', nullif(trim(p_note), '')))
   where id = c.id;
end;
$$;

-- Paso 10: cierra el período. Congela el informe; no genera asientos.
create or replace function public.close_period(p_closing_id uuid, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c public.monthly_closings;
  s text;
  missing text;
  snap jsonb;
  cur char(3);
  prop jsonb;
begin
  perform public.require('cerrar_periodos');
  select * into c from public.monthly_closings where id = p_closing_id for update;
  if not found then raise exception 'Cierre inexistente'; end if;
  if c.status <> 'en_curso' then raise exception 'El cierre de % no está en curso', to_char(c.period, 'MM/YYYY'); end if;
  perform public.check_period_closable(c.period);
  if c.period > public.first_period() and not exists (
      select 1 from public.monthly_closings where period = (c.period - interval '1 month')::date and status = 'cerrado') then
    raise exception 'Primero cerrá %', to_char(c.period - interval '1 month', 'MM/YYYY');
  end if;
  foreach s in array public.closing_steps() loop
    if not (c.steps ? s) then raise exception 'Falta completar el paso "%"', s; end if;
  end loop;
  missing := public.unreconciled_accounts(c.period);
  if missing is not null then raise exception 'Falta informar el saldo real de: %', missing; end if;

  -- La reserva confirmada no puede superar la caja (puede haber cambiado).
  prop := public.reserve_proposal(c.period);
  foreach cur in array array['ARS', 'USD']::char(3)[] loop
    if (c.reserve -> cur ->> 'amount')::numeric > greatest((prop -> cur ->> 'cash')::numeric, 0) then
      raise exception 'La caja en % cambió y ya no cubre la reserva confirmada: volvé a confirmar el paso 8', cur;
    end if;
  end loop;

  snap := public.period_report(c.period);
  snap := snap || jsonb_build_object('reserve', jsonb_build_object('proposal', prop, 'confirmed', c.reserve),
                                     'steps', c.steps, 'notes', nullif(trim(p_notes), ''),
                                     'closed_by', auth.uid(), 'closed_at', now());
  update public.monthly_closings
     set status = 'cerrado', snapshot = snap, closed_by = auth.uid(), closed_at = now(),
         notes = coalesce(nullif(trim(p_notes), ''), notes)
   where id = c.id;
  return snap;
end;
$$;

-- Reabre el último período cerrado (con motivo). El cierre queda como
-- historial y se puede iniciar uno nuevo para el mismo mes.
create or replace function public.reopen_period(p_closing_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.monthly_closings;
begin
  perform public.require('cerrar_periodos');
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'Indicá el motivo para reabrir'; end if;
  select * into c from public.monthly_closings where id = p_closing_id for update;
  if not found then raise exception 'Cierre inexistente'; end if;
  if c.status = 'en_curso' then
    -- Un cierre en curso se descarta (queda en el historial como reabierto).
    null;
  elsif c.status <> 'cerrado' then
    raise exception 'El cierre ya fue reabierto';
  elsif exists (select 1 from public.monthly_closings where period > c.period and status <> 'reabierto') then
    raise exception 'Hay meses posteriores cerrados o en curso: reabrilos primero, del más reciente al más antiguo';
  end if;
  update public.monthly_closings
     set status = 'reabierto', reopened_by = auth.uid(), reopened_at = now(), reopen_reason = trim(p_reason)
   where id = c.id;
end;
$$;

-- Marca como revisado un ajuste posterior al cierre.
create or replace function public.review_period_adjustment(p_id bigint, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require('cerrar_periodos');
  if p_note is null or length(trim(p_note)) < 3 then raise exception 'Agregá una nota de revisión'; end if;
  update public.period_adjustments set reviewed_by = auth.uid(), reviewed_at = now(), review_note = trim(p_note)
   where id = p_id and reviewed_at is null;
  if not found then raise exception 'Ajuste inexistente o ya revisado'; end if;
end;
$$;

-- =====================================================================
-- Informes de consulta
-- =====================================================================

-- Evolución mensual: caja al fin de cada mes, ingresos, gastos, resultado
-- y reserva del cierre (si el mes está cerrado), por moneda.
create or replace function public.monthly_evolution(p_from date, p_to date)
returns table (month date, currency char(3), cash_closing numeric, income numeric, expenses numeric, result numeric,
               reserve numeric, closed boolean)
language sql stable security definer set search_path = public as $$
  select m.m::date, c.cur,
         (select coalesce(sum(l.debit - l.credit), 0) from public.v_ledger_lines l
           where l.role = 'fondos' and l.currency = c.cur and l.entry_date <= public.month_end(m.m::date))::numeric(15,2),
         r.income, r.expenses, r.result,
         (select (mc.reserve -> c.cur ->> 'amount')::numeric from public.monthly_closings mc
           where mc.period = m.m::date and mc.status = 'cerrado'),
         exists (select 1 from public.monthly_closings mc where mc.period = m.m::date and mc.status = 'cerrado')
    from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') m(m)
    cross join (values ('ARS'::char(3)), ('USD'::char(3))) c(cur)
    cross join lateral (select * from public.period_result(m.m::date, public.month_end(m.m::date)) pr where pr.currency = c.cur) r
   where public.is_member()
   order by 1, 2;
$$;

-- Ingresos y gastos devengados por mes y categoría (para comparar meses).
create or replace function public.monthly_categories(p_from date, p_to date)
returns table (month date, currency char(3), type text, name text, amount numeric)
language sql stable security definer set search_path = public as $$
  select date_trunc('month', l.entry_date)::date, l.currency, l.ledger_kind::text, l.ledger_name,
         sum(case when l.ledger_kind = 'ingreso' then l.credit - l.debit else l.debit - l.credit end)::numeric(15,2)
    from public.v_ledger_lines l
   where l.ledger_kind in ('ingreso', 'gasto') and l.entry_date between date_trunc('month', p_from)::date and public.month_end(p_to)
     and public.is_member()
   group by 1, 2, 3, 4
   order by 1, 2, 3 desc, 5 desc;
$$;

-- Proyección de caja simple. Partidas esperadas desde hoy:
--   entradas: saldo pendiente de facturas (en su vencimiento, o emisión);
--   salidas: compromisos pendientes (en su vencimiento), vencimientos
--     futuros de gastos recurrentes todavía no generados (importe de la
--     plantilla) y reintegros a socios (en el mes actual).
-- Lo vencido se proyecta en el mes actual (marcado como vencido). No se
-- incluyen préstamos de socios (no tienen fecha), sueldos todavía no
-- acordados ni presupuestos sin facturar.
create or replace function public.cash_projection_items(p_months int default 3)
returns table (direction text, kind text, description text, currency char(3), due_date date, month date,
               amount numeric, overdue boolean, ref_id uuid)
language sql stable security definer set search_path = public as $$
  with h as (
    select date_trunc('month', public.today_ar())::date as m0,
           public.month_end((date_trunc('month', public.today_ar()) + make_interval(months => greatest(least(coalesce(p_months, 3), 24), 1) - 1))::date) as m_end,
           public.today_ar() as today
  ), items as (
    select 'entrada'::text as direction, 'factura'::text as kind,
           'Factura ' || i.number || ' · ' || i.client_name || ' · ' || i.project_name as description,
           i.currency, coalesce(i.due_date, i.issue_date) as due_date, i.outstanding as amount, i.id as ref_id
      from public.v_invoices i where not i.voided and i.outstanding > 0
    union all
    select 'salida', o.kind::text, o.description, o.currency, o.due_date, o.pending, o.id
      from public.v_obligations o where o.voided_at is null and o.pending > 0
    union all
    select 'salida', 'gasto_recurrente', r.name || ' (estimado)', r.currency, d.d::date, r.amount, r.id
      from public.recurring_expenses r cross join h
      cross join lateral generate_series(r.start_date,
                                         least(h.m_end, coalesce(r.end_date, h.m_end)),
                                         make_interval(months => case r.frequency when 'mensual' then 1 when 'bimestral' then 2
                                                                   when 'trimestral' then 3 when 'semestral' then 6 else 12 end)) d(d)
     where r.active and d.d::date >= h.m0
       and not exists (select 1 from public.obligations o where o.recurring_expense_id = r.id and o.due_date = d.d::date)
    union all
    select 'salida', 'reintegro', 'Reintegros a ' || p.name, p.currency, null::date, p.reimbursements_due, p.partner_id
      from public.v_partner_positions p where p.reimbursements_due > 0
  )
  select i.direction, i.kind, i.description, i.currency, i.due_date,
         greatest(date_trunc('month', coalesce(i.due_date, h.today)), h.m0)::date,
         i.amount::numeric(15,2), coalesce(i.due_date < h.today, false), i.ref_id
    from items i cross join h
   where coalesce(i.due_date, h.today) <= h.m_end and public.is_member()
   order by 6, 1, 5 nulls first;
$$;

create or replace function public.cash_projection(p_months int default 3)
returns table (month date, currency char(3), opening numeric, inflows numeric, outflows numeric, closing numeric)
language sql stable security definer set search_path = public as $$
  with m as (
    select g::date as month
      from generate_series(date_trunc('month', public.today_ar()),
                           date_trunc('month', public.today_ar()) + make_interval(months => greatest(least(coalesce(p_months, 3), 24), 1) - 1),
                           interval '1 month') g
  ), base as (
    select c.currency, c.cash from public.cash_as_of(public.today_ar()) c
  ), flows as (
    select m.month, b.currency, b.cash,
           coalesce((select sum(i.amount) from public.cash_projection_items(p_months) i
                      where i.month = m.month and i.currency = b.currency and i.direction = 'entrada'), 0) as inflows,
           coalesce((select sum(i.amount) from public.cash_projection_items(p_months) i
                      where i.month = m.month and i.currency = b.currency and i.direction = 'salida'), 0) as outflows
      from m cross join base b
  )
  select f.month, f.currency,
         (f.cash + coalesce(sum(f.inflows - f.outflows) over (partition by f.currency order by f.month
                                                              rows between unbounded preceding and 1 preceding), 0))::numeric(15,2),
         f.inflows::numeric(15,2), f.outflows::numeric(15,2),
         (f.cash + sum(f.inflows - f.outflows) over (partition by f.currency order by f.month))::numeric(15,2)
    from flows f
   where public.is_member()
   order by 2, 1;
$$;

-- Cierres con un resumen liviano (sin el informe completo).
create view public.v_closings with (security_invoker = true) as
select c.id, c.period, c.status, c.steps, c.reserve, c.notes, c.started_by, c.started_at, c.closed_by, c.closed_at,
       c.reopened_by, c.reopened_at, c.reopen_reason,
       (select count(*) from public.period_adjustments a where a.closing_id = c.id) as adjustments,
       (select count(*) from public.period_adjustments a where a.closing_id = c.id and a.reviewed_at is null) as adjustments_pending,
       c.snapshot -> 'cash' as cash
  from public.monthly_closings c;

-- =====================================================================
-- Seguridad
-- =====================================================================
alter table public.monthly_closings   enable row level security;
alter table public.period_adjustments enable row level security;
create policy members_read on public.monthly_closings   for select to authenticated using (public.is_member());
create policy members_read on public.period_adjustments for select to authenticated using (public.is_member());
-- Sin políticas de escritura: sólo mediante las funciones de arriba.
revoke delete on public.monthly_closings, public.period_adjustments from authenticated;

do $$
declare t text;
begin
  foreach t in array array['monthly_closings', 'period_adjustments'] loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function public.audit_row()', t || '_audit', t);
  end loop;
end;
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.today_ar(), public.month_end(date), public.first_period(),
  public.period_report(date), public.reserve_proposal(date), public.period_reconciliation(date),
  public.start_closing(date), public.mark_closing_step(uuid, text, text), public.unmark_closing_step(uuid, text),
  public.set_closing_reserve(uuid, numeric, numeric, text), public.close_period(uuid, text),
  public.reopen_period(uuid, text), public.review_period_adjustment(bigint, text),
  public.monthly_evolution(date, date), public.monthly_categories(date, date),
  public.cash_projection_items(int), public.cash_projection(int), public.closing_steps()
to authenticated;
revoke execute on function
  public.protect_closing(), public.protect_adjustment(), public.track_closed_period_entry(),
  public.period_accounts(date), public.period_result(date, date), public.cash_as_of(date),
  public.obligations_as_of(date), public.partner_liabilities_as_of(date), public.reserve_before(date, char),
  public.check_period_closable(date), public.unreconciled_accounts(date)
from public, anon, authenticated;
