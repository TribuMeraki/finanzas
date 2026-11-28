-- =====================================================================
-- Meraki Finanzas — Etapa 2: proyectos y facturación
-- Clientes, proveedores, proyectos, presupuestos (con versiones),
-- esquema de cobro por proyecto (50/50 por defecto), facturas, cobros
-- parciales, costos imputados a proyectos y resultado preliminar.
--
-- Principios (los mismos de la Etapa 1):
--   * Emitir una factura NO toca la caja: genera el asiento
--       Cuentas por cobrar (debe) / Ingresos por servicios (haber).
--   * Registrar un cobro SÍ: Fondos de la cuenta receptora (debe) /
--       Cuentas por cobrar (haber). La moneda del cobro es la de la
--       factura y la de la cuenta (ARS o USD).
--   * Si el banco descuenta impuestos al acreditar, el cobro se imputa
--     por el importe BRUTO (la factura queda saldada) y lo descontado es
--     un gasto aparte que sale de la misma cuenta (categoría elegible,
--     por defecto "Impuestos bancarios"): la caja refleja el neto.
--   * Facturas y cobros son operaciones del registro central: se anulan
--     con reversión (sólo administración), nunca se borran ni editan.
--   * Los costos de un proyecto son egresos y gastos de bolsillo con
--     project_id; se pagan desde la caja común sin importar quién facturó.
--
-- Esta migración sólo AGREGA tablas, columnas, vistas y funciones y
-- reemplaza funciones existentes. No modifica ni borra datos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.project_status as enum ('propuesta', 'en_curso', 'finalizado', 'cancelado');
create type public.budget_status  as enum ('borrador', 'enviado', 'aprobado', 'rechazado', 'reemplazado');

-- ---------------------------------------------------------------------
-- Clientes y proveedores
-- ---------------------------------------------------------------------
create table public.clients (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(trim(name)) > 0),
  notes      text,
  active     boolean not null default true,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.vendors (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(trim(name)) > 0),
  notes      text,
  active     boolean not null default true,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Proyectos
-- payment_terms: esquema de cobro, lista de hitos
--   [{"label": "Anticipo", "pct": 50, "when": "inicio"}, ...]
--   when ∈ inicio | finalizacion | otro. Los porcentajes suman 100.
-- ---------------------------------------------------------------------
create table public.projects (
  id            uuid primary key default gen_random_uuid(),
  number        bigint generated always as identity unique,
  name          text not null check (length(trim(name)) > 0),
  client_id     uuid not null references public.clients (id),
  service_type  text,
  description   text,
  currency      char(3) not null default 'ARS' check (currency in ('ARS', 'USD')),
  start_date    date,
  end_date      date,
  status        public.project_status not null default 'propuesta',
  payment_terms jsonb not null default '[{"label": "Anticipo", "pct": 50, "when": "inicio"},
                                         {"label": "Saldo al finalizar", "pct": 50, "when": "finalizacion"}]'::jsonb,
  created_by    uuid references auth.users (id) default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index projects_client_idx on public.projects (client_id);
create index projects_status_idx on public.projects (status);

-- ---------------------------------------------------------------------
-- Presupuestos (versiones). Sólo uno aprobado por proyecto: al aprobar
-- uno nuevo, el anterior pasa a "reemplazado". Lo aprobado no se edita.
-- ---------------------------------------------------------------------
create table public.budgets (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects (id),
  version     int not null check (version > 0),
  amount      numeric(15,2) not null check (amount > 0),
  currency    char(3) not null check (currency in ('ARS', 'USD')),
  status      public.budget_status not null default 'borrador',
  issued_on   date,
  approved_on date,
  notes       text,
  created_by  uuid references auth.users (id) default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (project_id, version)
);
create unique index budgets_one_approved on public.budgets (project_id) where status = 'aprobado';

-- ---------------------------------------------------------------------
-- Columnas nuevas en operaciones: proyecto, proveedor y factura.
-- ---------------------------------------------------------------------
alter table public.operations
  add column project_id uuid references public.projects (id),
  add column vendor_id  uuid references public.vendors (id);
create index operations_project_idx on public.operations (project_id) where project_id is not null;
create index operations_vendor_idx  on public.operations (vendor_id)  where vendor_id is not null;

-- ---------------------------------------------------------------------
-- Facturas emitidas. Cada factura tiene su operación "factura" (el
-- asiento). Los cobros son operaciones "cobro" con invoice_id.
-- ---------------------------------------------------------------------
create table public.invoices (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid not null references public.projects (id),
  operation_id      uuid not null unique references public.operations (id),
  issuer_partner_id uuid not null references public.partners (id),
  number            text not null check (length(trim(number)) > 0),
  issue_date        date not null,
  due_date          date,
  amount            numeric(15,2) not null check (amount > 0),
  currency          char(3) not null check (currency in ('ARS', 'USD')),
  concept           text,           -- hito del esquema de cobro (ej. "Anticipo")
  description       text,
  created_by        uuid not null references auth.users (id),
  created_at        timestamptz not null default now(),
  check (due_date is null or due_date >= issue_date)
);
create index invoices_project_idx on public.invoices (project_id);
create index invoices_issuer_idx  on public.invoices (issuer_partner_id, number);

alter table public.operations add column invoice_id uuid references public.invoices (id);
create index operations_invoice_idx on public.operations (invoice_id) where invoice_id is not null;

create trigger invoices_append_only before update or delete on public.invoices
  for each row execute function public.protect_append_only();

-- ---------------------------------------------------------------------
-- Plan de cuentas: cuentas por cobrar a clientes
-- ---------------------------------------------------------------------
alter table public.ledger_accounts drop constraint ledger_accounts_role_check;
alter table public.ledger_accounts add constraint ledger_accounts_role_check check (role in (
  'fondos', 'reintegros_por_pagar', 'prestamos_socio', 'aportes_socio',
  'categoria', 'apertura', 'diferencias_conciliacion', 'cambio_moneda', 'comisiones',
  'cuentas_por_cobrar'));
drop index public.ledger_accounts_singleton_uq;
create unique index ledger_accounts_singleton_uq
  on public.ledger_accounts (role)
  where role in ('apertura', 'diferencias_conciliacion', 'cambio_moneda', 'comisiones', 'cuentas_por_cobrar');

insert into public.ledger_accounts (name, kind, role)
values ('Cuentas por cobrar a clientes', 'activo', 'cuentas_por_cobrar');

-- Categoría por defecto para lo que descuenta el banco al acreditar un cobro.
insert into public.categories (name, kind) values ('Impuestos bancarios', 'gasto')
on conflict (name, kind) do nothing;

-- =====================================================================
-- Validaciones de proyectos y presupuestos
-- =====================================================================
create or replace function public.validate_project() returns trigger
language plpgsql set search_path = public as $$
declare
  total numeric := 0;
  item jsonb;
  labels text[] := '{}';
  lbl text;
begin
  if jsonb_typeof(new.payment_terms) <> 'array' or jsonb_array_length(new.payment_terms) = 0 then
    raise exception 'El esquema de cobro necesita al menos un hito';
  end if;
  for item in select * from jsonb_array_elements(new.payment_terms) loop
    lbl := trim(coalesce(item ->> 'label', ''));
    if lbl = '' then raise exception 'Cada hito del esquema de cobro necesita un nombre'; end if;
    if lbl = any (labels) then raise exception 'El hito "%" está repetido', lbl; end if;
    labels := labels || lbl;
    if (item ->> 'pct') is null or (item ->> 'pct')::numeric <= 0 or (item ->> 'pct')::numeric > 100 then
      raise exception 'El porcentaje del hito "%" debe estar entre 0 y 100', lbl;
    end if;
    if coalesce(item ->> 'when', 'otro') not in ('inicio', 'finalizacion', 'otro') then
      raise exception 'Momento de cobro inválido en el hito "%"', lbl;
    end if;
    total := total + (item ->> 'pct')::numeric;
  end loop;
  if total <> 100 then
    raise exception 'Los porcentajes del esquema de cobro suman % y deben sumar 100', total;
  end if;

  if tg_op = 'UPDATE' then
    if new.currency <> old.currency and (
         exists (select 1 from public.budgets where project_id = new.id)
      or exists (select 1 from public.invoices where project_id = new.id)) then
      raise exception 'No se puede cambiar la moneda de un proyecto que ya tiene presupuestos o facturas';
    end if;
    new.updated_at := now();
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;
create trigger projects_validate before insert or update on public.projects
  for each row execute function public.validate_project();

create or replace function public.validate_budget() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    select currency into new.currency from public.projects where id = new.project_id;
    if new.version is null then
      select coalesce(max(version), 0) + 1 into new.version from public.budgets where project_id = new.project_id;
    end if;
  else
    if new.project_id <> old.project_id or new.version <> old.version or new.currency <> old.currency then
      raise exception 'No se puede mover un presupuesto a otro proyecto ni cambiar su versión';
    end if;
    if old.status = 'reemplazado' then
      raise exception 'La versión % fue reemplazada y no se modifica', old.version;
    end if;
    if old.status = 'aprobado' and (new.status <> 'reemplazado'
         or new.amount <> old.amount or new.notes is distinct from old.notes
         or new.issued_on is distinct from old.issued_on or new.approved_on is distinct from old.approved_on) then
      raise exception 'El presupuesto aprobado no se edita: cargá una versión nueva y aprobala';
    end if;
  end if;

  if new.status = 'aprobado' and (tg_op = 'INSERT' or old.status <> 'aprobado') then
    new.approved_on := coalesce(new.approved_on, (now() at time zone 'America/Argentina/Buenos_Aires')::date);
    update public.budgets set status = 'reemplazado'
     where project_id = new.project_id and status = 'aprobado' and id <> new.id;
  end if;
  return new;
end;
$$;
create trigger budgets_validate before insert or update on public.budgets
  for each row execute function public.validate_budget();

-- =====================================================================
-- Validación de operaciones (reemplaza la de Etapa 1: agrega factura,
-- cobro, proyecto, proveedor y factura relacionada).
-- =====================================================================
create or replace function public.validate_operation() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cat_kind public.category_kind;
  start_date date;
  cur_from char(3);
  cur_to char(3);
begin
  -- Moneda: la define la cuenta. Las reversiones copian la de la original.
  if new.kind <> 'reversion' then
    select currency into cur_from from public.accounts where id = new.from_account_id;
    select currency into cur_to from public.accounts where id = new.to_account_id;
    if new.kind = 'cambio_moneda' then
      if new.from_account_id is null or new.to_account_id is null then
        raise exception 'Un cambio de moneda requiere cuenta de origen y de destino'; end if;
      if cur_from = cur_to then
        raise exception 'Las cuentas del cambio deben ser de distinta moneda (para la misma moneda usá una transferencia)'; end if;
      if new.amount_to is null then
        raise exception 'Indicá cuánto se recibió en la cuenta destino'; end if;
      new.currency := cur_from;
      new.currency_to := cur_to;
    else
      if new.amount_to is not null or new.currency_to is not null then
        raise exception 'Sólo un cambio de moneda lleva importe de destino'; end if;
      if cur_from is not null and cur_to is not null and cur_from <> cur_to then
        raise exception 'Origen (%) y destino (%) tienen distinta moneda: registralo como cambio de moneda', cur_from, cur_to; end if;
      new.currency := coalesce(cur_from, cur_to, new.currency);
    end if;
  end if;

  if coalesce(new.fee_amount, 0) > 0 and new.kind not in ('transferencia', 'cambio_moneda', 'cobro', 'reversion') then
    raise exception 'Sólo transferencias, cambios de moneda y cobros llevan comisión o impuestos descontados';
  end if;

  if new.kind <> 'reversion' then
    if new.project_id is not null and new.kind not in ('egreso', 'gasto_bolsillo', 'factura', 'cobro') then
      raise exception 'Sólo gastos, facturas y cobros se asocian a un proyecto'; end if;
    if new.vendor_id is not null and new.kind not in ('egreso', 'gasto_bolsillo') then
      raise exception 'Sólo los gastos llevan proveedor'; end if;
    if new.invoice_id is not null and new.kind <> 'cobro' then
      raise exception 'Sólo un cobro referencia una factura'; end if;
  end if;

  if new.category_id is not null then
    select kind into cat_kind from public.categories where id = new.category_id;
  end if;

  case new.kind
    when 'apertura' then
      if new.to_account_id is null or new.from_account_id is not null then
        raise exception 'La apertura requiere sólo la cuenta destino'; end if;
    when 'ingreso' then
      if new.to_account_id is null or new.from_account_id is not null then
        raise exception 'Un ingreso requiere la cuenta que recibió el dinero'; end if;
      if cat_kind is distinct from 'ingreso' then
        raise exception 'Un ingreso requiere una categoría de ingreso'; end if;
    when 'egreso' then
      if new.from_account_id is null or new.to_account_id is not null then
        raise exception 'Un egreso requiere la cuenta que pagó'; end if;
      if cat_kind is distinct from 'gasto' then
        raise exception 'Un egreso requiere una categoría de gasto'; end if;
    when 'cambio_moneda' then
      null; -- validado arriba
    when 'transferencia' then
      if new.from_account_id is null or new.to_account_id is null then
        raise exception 'Una transferencia requiere cuenta de origen y de destino'; end if;
      if new.from_account_id = new.to_account_id then
        raise exception 'El origen y el destino de la transferencia deben ser distintos'; end if;
    when 'gasto_bolsillo' then
      if new.partner_id is null then
        raise exception 'Indicá qué socio pagó con dinero propio'; end if;
      if new.from_account_id is not null or new.to_account_id is not null then
        raise exception 'Un gasto de bolsillo no mueve fondos de Meraki'; end if;
      if cat_kind is distinct from 'gasto' then
        raise exception 'Un gasto de bolsillo requiere una categoría de gasto'; end if;
    when 'reintegro', 'devolucion_prestamo' then
      if new.partner_id is null or new.from_account_id is null or new.to_account_id is not null then
        raise exception 'Indicá el socio y la cuenta desde la que se paga'; end if;
    when 'aporte', 'prestamo_recibido' then
      if new.partner_id is null or new.to_account_id is null or new.from_account_id is not null then
        raise exception 'Indicá el socio y la cuenta que recibió el dinero'; end if;
    when 'ajuste_conciliacion' then
      if (new.from_account_id is null) = (new.to_account_id is null) then
        raise exception 'Un ajuste afecta exactamente una cuenta'; end if;
    when 'factura' then
      if new.from_account_id is not null or new.to_account_id is not null then
        raise exception 'Emitir una factura no mueve dinero de ninguna cuenta'; end if;
      if new.partner_id is null then raise exception 'Indicá qué socio emitió la factura'; end if;
      if new.project_id is null then raise exception 'La factura debe pertenecer a un proyecto'; end if;
      if cat_kind is distinct from 'ingreso' then
        raise exception 'Una factura requiere una categoría de ingreso'; end if;
    when 'cobro' then
      if new.to_account_id is null or new.from_account_id is not null then
        raise exception 'Un cobro requiere la cuenta que recibió el dinero'; end if;
      if new.invoice_id is null or new.project_id is null then
        raise exception 'Un cobro debe estar ligado a una factura'; end if;
      if coalesce(new.fee_amount, 0) > 0 then
        if new.fee_amount >= new.amount then
          raise exception 'Lo que descontó el banco debe ser menor al importe cobrado'; end if;
        if cat_kind is distinct from 'gasto' then
          raise exception 'Elegí la categoría de gasto para lo que descontó el banco'; end if;
      end if;
    when 'reversion' then
      if new.reverses_id is null then
        raise exception 'Una reversión debe indicar la operación que revierte'; end if;
  end case;

  if new.kind not in ('reversion') and new.reverses_id is not null then
    raise exception 'Sólo una reversión puede referenciar otra operación';
  end if;

  -- Facturas anteriores al inicio: se admiten (son saldos a cobrar de antes),
  -- pero se contabilizan contra "Saldos de apertura" (ver post_operation).
  if new.kind not in ('apertura', 'reversion', 'ajuste_conciliacion', 'factura') then
    select (value #>> '{}')::date into start_date from public.settings where key = 'fecha_inicio';
    if start_date is not null and new.effective_date < start_date then
      raise exception 'La fecha % es anterior al inicio del registro (%). Usá la apertura para saldos previos.',
        new.effective_date, start_date;
    end if;
  end if;

  return new;
end;
$$;

-- Lo confirmado es inmutable salvo la imputación a proyecto/proveedor de
-- un gasto (no cambia el libro mayor) y el paso a "anulado".
create or replace function public.protect_operation() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Las operaciones no se borran: se anulan o se revierten';
  end if;

  if old.status = 'anulado' then
    raise exception 'La operación #% está anulada y no se puede modificar', old.number;
  end if;

  if (new.project_id is distinct from old.project_id or new.vendor_id is distinct from old.vendor_id)
     and old.kind not in ('egreso', 'gasto_bolsillo') then
    raise exception 'Sólo se puede cambiar el proyecto o proveedor de un gasto';
  end if;

  if old.status = 'confirmado' then
    if (new.status not in ('anulado', 'confirmado'))
       or (to_jsonb(new) - array['status','voided_by','voided_at','void_reason','exchange_rate','project_id','vendor_id'])
          <> (to_jsonb(old) - array['status','voided_by','voided_at','void_reason','exchange_rate','project_id','vendor_id']) then
      raise exception 'La operación #% está confirmada: corregila con una reversión', old.number;
    end if;
  end if;

  if new.status = 'anulado' and old.status = 'confirmado'
     and not exists (select 1 from public.operations where reverses_id = old.id) then
    raise exception 'Una operación confirmada sólo se anula con su reversión';
  end if;

  return new;
end;
$$;

-- =====================================================================
-- Motor de asientos (reemplaza el de Etapa 1: agrega factura y cobro)
-- =====================================================================
-- Comisión o impuesto descontado: gasto aparte que sale de la cuenta.
--   Transferencias y cambios: sale de la cuenta de origen → "Comisiones financieras".
--   Cobros: lo descuenta el banco de la cuenta receptora → categoría de gasto del cobro.
create or replace function public.post_fee(p_entry uuid, op public.operations) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(op.fee_amount, 0) > 0 then
    if op.kind = 'cobro' then
      insert into public.journal_lines (entry_id, ledger_account_id, currency, debit, credit) values
        (p_entry, public.ledger_id('categoria', p_category => op.category_id), op.currency, op.fee_amount, 0),
        (p_entry, public.ledger_id('fondos', p_account => op.to_account_id), op.currency, 0, op.fee_amount);
    else
      insert into public.journal_lines (entry_id, ledger_account_id, currency, debit, credit) values
        (p_entry, public.ledger_id('comisiones'), op.currency, op.fee_amount, 0),
        (p_entry, public.ledger_id('fondos', p_account => op.from_account_id), op.currency, 0, op.fee_amount);
    end if;
  end if;
end;
$$;

create or replace function public.post_operation(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  op public.operations;
  entry uuid;
  dr uuid; cr uuid;
  start_date date;
begin
  select * into op from public.operations where id = p_id for update;
  if exists (select 1 from public.journal_entries where operation_id = p_id) then
    raise exception 'La operación #% ya tiene asiento', op.number;
  end if;

  insert into public.journal_entries (operation_id, entry_date)
  values (op.id, op.effective_date) returning id into entry;

  if op.kind = 'reversion' then
    insert into public.journal_lines (entry_id, ledger_account_id, currency, debit, credit)
    select entry, l.ledger_account_id, l.currency, l.credit, l.debit
      from public.journal_lines l
      join public.journal_entries e on e.id = l.entry_id
     where e.operation_id = op.reverses_id
     order by l.id;
    return entry;
  end if;

  if op.kind = 'cambio_moneda' then
    insert into public.journal_lines (entry_id, ledger_account_id, currency, debit, credit) values
      (entry, public.ledger_id('cambio_moneda'), op.currency, op.amount, 0),
      (entry, public.ledger_id('fondos', p_account => op.from_account_id), op.currency, 0, op.amount),
      (entry, public.ledger_id('fondos', p_account => op.to_account_id), op.currency_to, op.amount_to, 0),
      (entry, public.ledger_id('cambio_moneda'), op.currency_to, 0, op.amount_to);
    perform public.post_fee(entry, op);
    return entry;
  end if;

  case op.kind
    when 'apertura' then
      dr := public.ledger_id('fondos', p_account => op.to_account_id);
      cr := public.ledger_id('apertura');
    when 'ingreso' then
      dr := public.ledger_id('fondos', p_account => op.to_account_id);
      cr := public.ledger_id('categoria', p_category => op.category_id);
    when 'egreso' then
      dr := public.ledger_id('categoria', p_category => op.category_id);
      cr := public.ledger_id('fondos', p_account => op.from_account_id);
    when 'transferencia' then
      dr := public.ledger_id('fondos', p_account => op.to_account_id);
      cr := public.ledger_id('fondos', p_account => op.from_account_id);
    when 'gasto_bolsillo' then
      dr := public.ledger_id('categoria', p_category => op.category_id);
      cr := public.ledger_id('reintegros_por_pagar', p_partner => op.partner_id);
    when 'reintegro' then
      dr := public.ledger_id('reintegros_por_pagar', p_partner => op.partner_id);
      cr := public.ledger_id('fondos', p_account => op.from_account_id);
    when 'aporte' then
      dr := public.ledger_id('fondos', p_account => op.to_account_id);
      cr := public.ledger_id('aportes_socio', p_partner => op.partner_id);
    when 'prestamo_recibido' then
      dr := public.ledger_id('fondos', p_account => op.to_account_id);
      cr := public.ledger_id('prestamos_socio', p_partner => op.partner_id);
    when 'devolucion_prestamo' then
      dr := public.ledger_id('prestamos_socio', p_partner => op.partner_id);
      cr := public.ledger_id('fondos', p_account => op.from_account_id);
    when 'ajuste_conciliacion' then
      if op.to_account_id is not null then
        dr := public.ledger_id('fondos', p_account => op.to_account_id);
        cr := public.ledger_id('diferencias_conciliacion');
      else
        dr := public.ledger_id('diferencias_conciliacion');
        cr := public.ledger_id('fondos', p_account => op.from_account_id);
      end if;
    when 'factura' then
      -- No toca la caja. Si es anterior al inicio del registro, el ingreso
      -- pertenece al período previo y va contra "Saldos de apertura".
      select (value #>> '{}')::date into start_date from public.settings where key = 'fecha_inicio';
      dr := public.ledger_id('cuentas_por_cobrar');
      if start_date is not null and op.effective_date < start_date then
        cr := public.ledger_id('apertura');
      else
        cr := public.ledger_id('categoria', p_category => op.category_id);
      end if;
    when 'cobro' then
      dr := public.ledger_id('fondos', p_account => op.to_account_id);
      cr := public.ledger_id('cuentas_por_cobrar');
  end case;

  insert into public.journal_lines (entry_id, ledger_account_id, currency, debit, credit)
  values (entry, dr, op.currency, op.amount, 0), (entry, cr, op.currency, 0, op.amount);
  perform public.post_fee(entry, op);
  return entry;
end;
$$;

-- =====================================================================
-- API
-- =====================================================================

-- create_operation: suma proyecto y proveedor (para gastos). Facturas y
-- cobros tienen sus propias funciones.
drop function public.create_operation(public.operation_kind, date, numeric, text, uuid, uuid, uuid, uuid, text,
                                      public.operation_status, char, numeric, numeric);
create or replace function public.create_operation(
  p_kind            public.operation_kind,
  p_effective_date  date,
  p_amount          numeric,
  p_description     text,
  p_from_account_id uuid default null,
  p_to_account_id   uuid default null,
  p_partner_id      uuid default null,
  p_category_id     uuid default null,
  p_counterparty    text default null,
  p_status          public.operation_status default 'confirmado',
  p_currency        char(3) default 'ARS',
  p_amount_to       numeric default null,
  p_fee_amount      numeric default null,
  p_project_id      uuid default null,
  p_vendor_id       uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.require('member');
  if p_kind = 'reversion' then
    raise exception 'Las reversiones se crean anulando una operación';
  elsif p_kind in ('factura', 'cobro') then
    raise exception 'Las facturas y los cobros se registran desde el proyecto';
  elsif p_kind = 'apertura' then
    perform public.require('registrar_apertura');
  elsif p_kind = 'ajuste_conciliacion' then
    perform public.require('ajustar_conciliacion');
  end if;
  if p_status = 'anulado' then
    raise exception 'Estado inicial inválido';
  end if;
  if p_amount is null or p_amount <= 0 or round(p_amount, 2) <> p_amount
     or (p_amount_to is not null and (p_amount_to <= 0 or round(p_amount_to, 2) <> p_amount_to))
     or (p_fee_amount is not null and (p_fee_amount < 0 or round(p_fee_amount, 2) <> p_fee_amount)) then
    raise exception 'El importe debe ser positivo y con hasta dos decimales';
  end if;

  insert into public.operations (kind, status, effective_date, amount, currency, amount_to, fee_amount, description,
    from_account_id, to_account_id, partner_id, category_id, counterparty, project_id, vendor_id, created_by)
  values (p_kind, case when p_status = 'confirmado' then 'borrador' else p_status end,
    p_effective_date, p_amount, coalesce(p_currency, 'ARS'), p_amount_to, nullif(p_fee_amount, 0), trim(p_description),
    p_from_account_id, p_to_account_id, p_partner_id, p_category_id,
    nullif(trim(p_counterparty), ''), p_project_id, p_vendor_id, auth.uid())
  returning id into v_id;

  if p_status = 'confirmado' then
    perform public.confirm_operation(v_id);
  end if;
  return v_id;
end;
$$;

-- Anula una operación. Si estaba confirmada, genera la reversión espejo.
-- Una factura con cobros vigentes no se anula: primero se anulan los cobros.
create or replace function public.void_operation(p_id uuid, p_reason text, p_date date default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  op public.operations;
  rev uuid;
begin
  perform public.require('member');
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'Indicá el motivo de la anulación';
  end if;
  select * into op from public.operations where id = p_id for update;
  if not found then raise exception 'Operación inexistente'; end if;

  if op.kind = 'factura' and exists (
      select 1 from public.operations c join public.invoices i on i.id = c.invoice_id
       where i.operation_id = op.id and c.kind = 'cobro' and c.status <> 'anulado') then
    raise exception 'La factura tiene cobros registrados: anulá primero los cobros';
  end if;

  if op.status = 'anulado' then
    raise exception 'La operación #% ya está anulada', op.number;
  elsif op.status in ('borrador', 'pendiente') then
    if op.created_by <> auth.uid() and not public.is_admin() then
      raise exception 'Sólo quien la registró o un administrador puede descartarla';
    end if;
    update public.operations
       set status = 'anulado', voided_by = auth.uid(), voided_at = now(), void_reason = trim(p_reason)
     where id = p_id;
    return null;
  end if;

  -- confirmada
  perform public.require('anular_confirmados');
  if op.kind = 'reversion' then
    raise exception 'Una reversión no se revierte: registrá la operación correcta de nuevo';
  end if;

  insert into public.operations (kind, status, effective_date, amount, currency, amount_to, currency_to, fee_amount, description,
      from_account_id, to_account_id, partner_id, category_id, counterparty, project_id, vendor_id, invoice_id,
      reverses_id, void_reason, created_by, confirmed_by, confirmed_at)
  values ('reversion', 'confirmado', coalesce(p_date, current_date), op.amount, op.currency, op.amount_to, op.currency_to, op.fee_amount,
      'Reversión de #' || op.number || ': ' || op.description,
      op.to_account_id, op.from_account_id, op.partner_id, op.category_id, op.counterparty, op.project_id, op.vendor_id, op.invoice_id,
      op.id, trim(p_reason), auth.uid(), auth.uid(), now())
  returning id into rev;

  perform public.post_operation(rev);

  update public.operations
     set status = 'anulado', voided_by = auth.uid(), voided_at = now(), void_reason = trim(p_reason)
   where id = p_id;
  return rev;
end;
$$;

-- Emite una factura: crea la operación "factura" (confirmada) y su ficha.
-- Un socio sólo emite a su nombre; un administrador puede cargar la de otro.
create or replace function public.create_invoice(
  p_project_id        uuid,
  p_issuer_partner_id uuid,
  p_number            text,
  p_issue_date        date,
  p_amount            numeric,
  p_due_date          date default null,
  p_concept           text default null,
  p_description       text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  prj public.projects;
  cat uuid;
  start_date date;
  op_id uuid;
  inv_id uuid;
  issuer_name text;
begin
  perform public.require('member');
  select * into prj from public.projects where id = p_project_id;
  if not found then raise exception 'Proyecto inexistente'; end if;
  if prj.status = 'cancelado' then raise exception 'El proyecto está cancelado'; end if;

  if not public.is_admin() and p_issuer_partner_id is distinct from
     (select partner_id from public.members where user_id = auth.uid()) then
    raise exception 'Acceso denegado: cada socio carga sus propias facturas' using errcode = '42501';
  end if;
  select name into issuer_name from public.partners where id = p_issuer_partner_id;
  if issuer_name is null then raise exception 'Indicá qué socio emitió la factura'; end if;

  if p_number is null or length(trim(p_number)) = 0 then raise exception 'Indicá el número de factura'; end if;
  if p_amount is null or p_amount <= 0 or round(p_amount, 2) <> p_amount then
    raise exception 'El importe debe ser positivo y con hasta dos decimales';
  end if;
  if p_issue_date is null then raise exception 'Indicá la fecha de emisión'; end if;
  if p_due_date is not null and p_due_date < p_issue_date then
    raise exception 'El vencimiento no puede ser anterior a la emisión';
  end if;
  if exists (select 1 from public.invoices i join public.operations o on o.id = i.operation_id
              where i.issuer_partner_id = p_issuer_partner_id and lower(trim(i.number)) = lower(trim(p_number))
                and o.status <> 'anulado') then
    raise exception '% ya tiene una factura vigente con el número %', issuer_name, trim(p_number);
  end if;
  if p_concept is not null and not exists (
      select 1 from jsonb_array_elements(prj.payment_terms) t where t ->> 'label' = p_concept) then
    raise exception 'El concepto "%" no está en el esquema de cobro del proyecto', p_concept;
  end if;

  select (value #>> '{}')::date into start_date from public.settings where key = 'fecha_inicio';
  if start_date is not null and p_issue_date < start_date then
    perform public.require('registrar_apertura');
  end if;

  select id into cat from public.categories where kind = 'ingreso' and name = 'Servicios audiovisuales';
  if cat is null then
    select id into cat from public.categories where kind = 'ingreso' and active order by created_at limit 1;
  end if;

  insert into public.operations (kind, status, effective_date, amount, currency, description,
      partner_id, category_id, counterparty, project_id, created_by)
  values ('factura', 'borrador', p_issue_date, p_amount, prj.currency,
      'Factura ' || trim(p_number) || ' · ' || prj.name || coalesce(' · ' || nullif(trim(p_concept), ''), ''),
      p_issuer_partner_id, cat, (select name from public.clients where id = prj.client_id), prj.id, auth.uid())
  returning id into op_id;

  insert into public.invoices (project_id, operation_id, issuer_partner_id, number, issue_date, due_date,
      amount, currency, concept, description, created_by)
  values (prj.id, op_id, p_issuer_partner_id, trim(p_number), p_issue_date, p_due_date,
      p_amount, prj.currency, nullif(trim(p_concept), ''), nullif(trim(p_description), ''), auth.uid())
  returning id into inv_id;

  perform public.confirm_operation(op_id);
  return inv_id;
end;
$$;

-- Registra un cobro (total o parcial) de una factura. Aumenta la caja de la
-- cuenta receptora. No puede superar el saldo pendiente de la factura.
-- p_amount es el importe BRUTO que cancela la factura; p_bank_fee es lo que
-- el banco descontó al acreditar (impuestos): entra a la caja el neto y lo
-- descontado queda como gasto de la categoría p_fee_category_id.
-- Lo carga quien emitió la factura, el custodio de la cuenta o un admin.
-- No depende del mes de la factura: un saldo puede cobrarse meses después.
create or replace function public.register_collection(
  p_invoice_id      uuid,
  p_amount          numeric,
  p_date            date,
  p_to_account_id   uuid,
  p_description     text default null,
  p_bank_fee        numeric default null,
  p_fee_category_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  inv public.invoices;
  inv_status public.operation_status;
  acc public.accounts;
  me uuid;
  collected numeric(15,2);
  op_id uuid;
begin
  perform public.require('member');
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Factura inexistente'; end if;
  select status into inv_status from public.operations where id = inv.operation_id;
  if inv_status = 'anulado' then raise exception 'La factura % está anulada', inv.number; end if;

  select * into acc from public.accounts where id = p_to_account_id;
  if not found then raise exception 'Indicá la cuenta que recibió el dinero'; end if;
  if not acc.active then raise exception 'La cuenta % está inactiva', acc.name; end if;
  if acc.currency <> inv.currency then
    raise exception 'La factura es en % y la cuenta % es en %: elegí una cuenta en %',
      inv.currency, acc.name, acc.currency, inv.currency;
  end if;

  select partner_id into me from public.members where user_id = auth.uid();
  if not public.is_admin() and me is distinct from inv.issuer_partner_id and me is distinct from acc.partner_id then
    raise exception 'Acceso denegado: el cobro lo carga quien emitió la factura o quien recibió el dinero' using errcode = '42501';
  end if;

  if p_amount is null or p_amount <= 0 or round(p_amount, 2) <> p_amount then
    raise exception 'El importe debe ser positivo y con hasta dos decimales';
  end if;
  if p_bank_fee is not null and (p_bank_fee < 0 or round(p_bank_fee, 2) <> p_bank_fee) then
    raise exception 'Lo que descontó el banco debe ser un importe con hasta dos decimales';
  end if;
  if coalesce(p_bank_fee, 0) > 0 and p_fee_category_id is null then
    select id into p_fee_category_id from public.categories where kind = 'gasto' and name = 'Impuestos bancarios';
  end if;
  if p_date is null then raise exception 'Indicá la fecha del cobro'; end if;
  if p_date < inv.issue_date then raise exception 'El cobro no puede ser anterior a la emisión de la factura'; end if;

  select coalesce(sum(amount), 0) into collected from public.operations
   where invoice_id = inv.id and kind = 'cobro' and status <> 'anulado';
  if collected + p_amount > inv.amount then
    raise exception 'El cobro supera el saldo de la factura % (pendiente: % %)',
      inv.number, inv.amount - collected, inv.currency;
  end if;

  insert into public.operations (kind, status, effective_date, amount, currency, fee_amount, category_id, description,
      to_account_id, partner_id, counterparty, project_id, invoice_id, created_by)
  values ('cobro', 'borrador', p_date, p_amount, inv.currency, nullif(p_bank_fee, 0),
      case when coalesce(p_bank_fee, 0) > 0 then p_fee_category_id end,
      coalesce(nullif(trim(p_description), ''), 'Cobro factura ' || inv.number),
      acc.id, acc.partner_id, (select c.name from public.projects p join public.clients c on c.id = p.client_id where p.id = inv.project_id),
      inv.project_id, inv.id, auth.uid())
  returning id into op_id;

  perform public.confirm_operation(op_id);
  return op_id;
end;
$$;

-- Imputa (o desimputa) un gasto a un proyecto y/o proveedor. No cambia el
-- libro mayor; queda en la auditoría. Lo hace quien lo cargó o un admin.
create or replace function public.set_operation_project(p_operation_id uuid, p_project_id uuid, p_vendor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare op public.operations;
begin
  perform public.require('member');
  select * into op from public.operations where id = p_operation_id for update;
  if not found then raise exception 'Operación inexistente'; end if;
  if op.kind not in ('egreso', 'gasto_bolsillo') then
    raise exception 'Sólo los gastos se imputan a un proyecto';
  end if;
  if op.created_by <> auth.uid() and not public.is_admin() then
    raise exception 'Acceso denegado: sólo quien cargó el gasto o un administrador lo imputa' using errcode = '42501';
  end if;
  update public.operations set project_id = p_project_id, vendor_id = p_vendor_id where id = p_operation_id;
end;
$$;

-- =====================================================================
-- Vistas (respetan RLS de quien consulta)
-- =====================================================================

-- Facturas con lo cobrado, el saldo y el estado derivado.
create view public.v_invoices with (security_invoker = true) as
select i.id, i.project_id, i.operation_id, i.issuer_partner_id, i.number, i.issue_date, i.due_date,
       i.amount, i.currency, i.concept, i.description, i.created_by, i.created_at,
       o.number as operation_number,
       p.name as project_name, p.client_id, c.name as client_name, pa.name as issuer_name,
       (o.status = 'anulado') as voided,
       coalesce(col.collected, 0)::numeric(15,2) as collected,
       (case when o.status = 'anulado' then 0 else i.amount - coalesce(col.collected, 0) end)::numeric(15,2) as outstanding,
       coalesce(col.bank_fees, 0)::numeric(15,2) as bank_fees,
       (coalesce(col.collected, 0) - coalesce(col.bank_fees, 0))::numeric(15,2) as net_received,
       col.last_collected_on,
       -- Antigüedad del saldo pendiente: días desde la emisión y días de atraso
       -- respecto del vencimiento (o de la emisión si no tiene vencimiento).
       case when o.status <> 'anulado' and i.amount > coalesce(col.collected, 0)
            then greatest((now() at time zone 'America/Argentina/Buenos_Aires')::date - i.issue_date, 0) end as days_outstanding,
       case when o.status <> 'anulado' and i.amount > coalesce(col.collected, 0)
            then greatest((now() at time zone 'America/Argentina/Buenos_Aires')::date - coalesce(i.due_date, i.issue_date), 0) end as days_overdue,
       case
         when o.status = 'anulado' then 'anulada'
         when coalesce(col.collected, 0) >= i.amount then 'cobrada'
         when i.due_date is not null and i.due_date < (now() at time zone 'America/Argentina/Buenos_Aires')::date then 'vencida'
         when coalesce(col.collected, 0) > 0 then 'parcial'
         else 'emitida'
       end as state
  from public.invoices i
  join public.operations o on o.id = i.operation_id
  join public.projects p on p.id = i.project_id
  join public.clients c on c.id = p.client_id
  join public.partners pa on pa.id = i.issuer_partner_id
  left join lateral (
    select sum(x.amount) as collected, sum(coalesce(x.fee_amount, 0)) as bank_fees, max(x.effective_date) as last_collected_on
      from public.operations x
     where x.invoice_id = i.id and x.kind = 'cobro' and x.status = 'confirmado') col on true;

-- Costos imputados a cada proyecto, por moneda.
--   paid: egresos pagados desde la caja; out_of_pocket: pagados por un socio
--   con dinero propio (Meraki se los debe reintegrar).
--   bank_fees: impuestos que el banco descontó al acreditar cobros del proyecto.
create view public.v_project_costs with (security_invoker = true) as
select c.project_id, c.currency,
       sum(c.amount) filter (where c.kind = 'egreso')::numeric(15,2) as paid,
       sum(c.amount) filter (where c.kind = 'gasto_bolsillo')::numeric(15,2) as out_of_pocket,
       sum(c.amount) filter (where c.kind = 'cobro')::numeric(15,2) as bank_fees,
       sum(c.amount)::numeric(15,2) as total,
       count(*) filter (where c.kind <> 'cobro') as operations
  from (
    select o.project_id, o.currency, o.kind, o.amount
      from public.operations o
     where o.project_id is not null and o.status = 'confirmado' and o.kind in ('egreso', 'gasto_bolsillo')
    union all
    select o.project_id, o.currency, o.kind, o.fee_amount
      from public.operations o
     where o.status = 'confirmado' and o.kind = 'cobro' and coalesce(o.fee_amount, 0) > 0
  ) c
 group by c.project_id, c.currency;

-- Ficha resumida de cada proyecto: presupuesto, facturado, cobrado, saldos
-- y costos en la moneda del proyecto.
create view public.v_projects with (security_invoker = true) as
select p.*, c.name as client_name,
       b.amount as approved_budget, b.version as approved_version,
       coalesce(inv.invoiced, 0)::numeric(15,2) as invoiced,
       coalesce(inv.collected, 0)::numeric(15,2) as collected,
       (case when b.amount is null then null else greatest(b.amount - coalesce(inv.invoiced, 0), 0) end)::numeric(15,2) as to_invoice,
       (coalesce(inv.invoiced, 0) - coalesce(inv.collected, 0))::numeric(15,2) as to_collect,
       coalesce(inv.open_invoices, 0) as open_invoices,
       coalesce(pc.total, 0)::numeric(15,2) as costs,
       exists (select 1 from public.v_project_costs x where x.project_id = p.id and x.currency <> p.currency) as has_other_currency_costs
  from public.projects p
  join public.clients c on c.id = p.client_id
  left join public.budgets b on b.project_id = p.id and b.status = 'aprobado'
  left join lateral (
    select sum(v.amount) filter (where not v.voided) as invoiced,
           sum(v.collected) filter (where not v.voided) as collected,
           count(*) filter (where not v.voided and v.outstanding > 0) as open_invoices
      from public.v_invoices v where v.project_id = p.id) inv on true
  left join public.v_project_costs pc on pc.project_id = p.id and pc.currency = p.currency;

-- =====================================================================
-- Seguridad
-- =====================================================================
alter table public.clients  enable row level security;
alter table public.vendors  enable row level security;
alter table public.projects enable row level security;
alter table public.budgets  enable row level security;
alter table public.invoices enable row level security;

create policy members_read on public.clients  for select to authenticated using (public.is_member());
create policy members_read on public.vendors  for select to authenticated using (public.is_member());
create policy members_read on public.projects for select to authenticated using (public.is_member());
create policy members_read on public.budgets  for select to authenticated using (public.is_member());
create policy members_read on public.invoices for select to authenticated using (public.is_member());

-- Cualquier socio da de alta y edita clientes, proveedores, proyectos y
-- presupuestos (la app pide doble confirmación). No se borran: se cancelan
-- o desactivan. Facturas: sólo mediante create_invoice.
create policy members_insert on public.clients  for insert to authenticated with check (public.is_member());
create policy members_update on public.clients  for update to authenticated using (public.is_member()) with check (public.is_member());
create policy members_insert on public.vendors  for insert to authenticated with check (public.is_member());
create policy members_update on public.vendors  for update to authenticated using (public.is_member()) with check (public.is_member());
create policy members_insert on public.projects for insert to authenticated with check (public.is_member());
create policy members_update on public.projects for update to authenticated using (public.is_member()) with check (public.is_member());
create policy members_insert on public.budgets  for insert to authenticated with check (public.is_member());
create policy members_update on public.budgets  for update to authenticated using (public.is_member()) with check (public.is_member());
revoke delete on public.clients, public.vendors, public.projects, public.budgets, public.invoices from authenticated;

do $$
declare t text;
begin
  foreach t in array array['clients', 'vendors', 'projects', 'budgets', 'invoices'] loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function public.audit_row()', t || '_audit', t);
  end loop;
end;
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.create_operation(public.operation_kind, date, numeric, text, uuid, uuid, uuid, uuid, text,
                          public.operation_status, char, numeric, numeric, uuid, uuid),
  public.void_operation(uuid, text, date),
  public.create_invoice(uuid, uuid, text, date, numeric, date, text, text),
  public.register_collection(uuid, numeric, date, uuid, text, numeric, uuid),
  public.set_operation_project(uuid, uuid, uuid)
to authenticated;
revoke execute on function public.validate_project(), public.validate_budget(),
  public.validate_operation(), public.protect_operation(), public.post_operation(uuid)
from public, anon, authenticated;
