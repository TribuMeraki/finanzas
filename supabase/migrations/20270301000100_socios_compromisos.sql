-- =====================================================================
-- Meraki Finanzas — Etapa 3: administración de socios y compromisos
-- Sueldos variables por período, adicional por rodaje, gastos
-- recurrentes, equipamiento en cuotas y vencimientos de proveedores.
--
-- Principios:
--   * Un COMPROMISO (tabla obligations) es algo que Meraki debe pagar.
--     Lo pendiente de cada uno = importe − pagos confirmados.
--   * Sueldos y adicionales se DEVENGAN en el libro mayor cuando el
--     importe queda definido (operación "remuneracion"):
--         Gastos: Sueldos / Adicionales (debe)  ←→  Sueldos / Adicionales por pagar a X (haber)
--     y su pago (operación "pago_remuneracion") los cancela:
--         X por pagar (debe)  ←→  Fondos de la cuenta que pagó (haber)
--   * Cuotas, gastos recurrentes y vencimientos de proveedores NO tocan
--     el libro mayor hasta que se pagan: cada pago es un egreso (o un
--     gasto de bolsillo) ligado al compromiso. Una cuota futura es un
--     compromiso, no un egreso.
--   * Reintegros y préstamos de socios ya son pasivos del libro mayor
--     desde la Etapa 1; se suman a los compromisos en las pantallas.
--   * Disponible = caja real − compromisos pendientes.
--   * Ningún importe se asume: sueldos los carga quien tenga el permiso,
--     el adicional por rodaje se configura y el criterio para rodajes de
--     varios días queda sin definir hasta que se elija.
--
-- Se aplica en UNA sola ejecución (SQL Editor). Los valores nuevos del
-- enum operation_kind se usan sólo dentro de funciones plpgsql (que se
-- evalúan al ejecutarse) o comparando kind::text, porque Postgres no
-- permite usar un valor de enum agregado en la misma transacción.
--
-- Esta migración sólo AGREGA tablas, columnas, vistas y funciones y
-- reemplaza funciones existentes. No modifica ni borra datos.
-- =====================================================================

alter type public.operation_kind add value if not exists 'remuneracion';      -- devengamiento de sueldo o adicional; no toca la caja
alter type public.operation_kind add value if not exists 'pago_remuneracion'; -- pago (total, parcial o adelanto) de sueldo o adicional

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.obligation_kind as enum ('sueldo', 'adicional_rodaje', 'gasto_recurrente', 'cuota', 'proveedor');
create type public.recurrence_frequency as enum ('mensual', 'bimestral', 'trimestral', 'semestral', 'anual');
create type public.shoot_status as enum ('pendiente', 'confirmada', 'anulada');

-- ---------------------------------------------------------------------
-- Plan de cuentas: sueldos y adicionales por pagar, por socio
-- ---------------------------------------------------------------------
alter table public.ledger_accounts drop constraint ledger_accounts_role_check;
alter table public.ledger_accounts add constraint ledger_accounts_role_check check (role in (
  'fondos', 'reintegros_por_pagar', 'prestamos_socio', 'aportes_socio',
  'categoria', 'apertura', 'diferencias_conciliacion', 'cambio_moneda', 'comisiones',
  'cuentas_por_cobrar', 'sueldos_por_pagar', 'adicionales_por_pagar'));
alter table public.ledger_accounts drop constraint if exists ledger_accounts_check1;
alter table public.ledger_accounts add constraint ledger_accounts_partner_check check (
  role not in ('reintegros_por_pagar', 'prestamos_socio', 'aportes_socio', 'sueldos_por_pagar', 'adicionales_por_pagar')
  or partner_id is not null);

create or replace function public.ensure_ledger_for_partner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.ledger_accounts (name, kind, role, partner_id) values
    ('Reintegros por pagar a ' || new.name, 'pasivo', 'reintegros_por_pagar', new.id),
    ('Préstamos de ' || new.name, 'pasivo', 'prestamos_socio', new.id),
    ('Aportes de ' || new.name, 'patrimonio', 'aportes_socio', new.id),
    ('Sueldos por pagar a ' || new.name, 'pasivo', 'sueldos_por_pagar', new.id),
    ('Adicionales por pagar a ' || new.name, 'pasivo', 'adicionales_por_pagar', new.id)
  on conflict (role, partner_id) where partner_id is not null do update set name = excluded.name;
  return new;
end;
$$;

insert into public.ledger_accounts (name, kind, role, partner_id)
select 'Sueldos por pagar a ' || p.name, 'pasivo'::public.ledger_kind, 'sueldos_por_pagar', p.id from public.partners p
union all
select 'Adicionales por pagar a ' || p.name, 'pasivo'::public.ledger_kind, 'adicionales_por_pagar', p.id from public.partners p
on conflict (role, partner_id) where partner_id is not null do nothing;

-- Categorías que usa esta etapa (ya existen desde la Etapa 1; por las dudas).
insert into public.categories (name, kind) values
  ('Sueldos', 'gasto'), ('Adicionales', 'gasto'), ('Cuotas', 'gasto'),
  ('Gastos operativos', 'gasto'), ('Obligaciones fiscales', 'gasto'), ('Costos de producción', 'gasto')
on conflict (name, kind) do nothing;

-- ---------------------------------------------------------------------
-- Parámetros: adicional por rodaje y permisos nuevos (sin importes)
--   beneficiario: socio que cobra el adicional (Maru)
--   importe: importe fijo por jornada/rodaje (null = sin configurar)
--   criterio: cómo se cuenta un rodaje de varios días
--     por_jornada = un adicional por cada día · por_rodaje = uno por rodaje
--     null = sin definir (sólo se pueden cargar rodajes de un día)
-- ---------------------------------------------------------------------
insert into public.settings (key, value)
values ('adicional_rodaje', jsonb_build_object(
          'beneficiario', (select id from public.partners where name = 'Maru'),
          'importe', null,
          'moneda', 'ARS',
          'criterio', null))
on conflict (key) do nothing;

update public.settings
   set value = jsonb_build_object('gestionar_sueldos', false, 'configurar_adicional', false) || value
 where key = 'permisos';

-- ---------------------------------------------------------------------
-- Gastos recurrentes (plantillas). Cada vencimiento genera un compromiso.
-- ---------------------------------------------------------------------
create table public.recurring_expenses (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (length(trim(name)) > 0),
  category_id        uuid not null references public.categories (id),
  vendor_id          uuid references public.vendors (id),
  partner_id         uuid references public.partners (id),  -- ej.: monotributo de un socio
  currency           char(3) not null default 'ARS' check (currency in ('ARS', 'USD')),
  amount             numeric(15,2) not null check (amount > 0),
  variable           boolean not null default false,  -- importe estimado: se confirma al pagar
  frequency          public.recurrence_frequency not null default 'mensual',
  start_date         date not null,                   -- primer vencimiento
  end_date           date,
  default_account_id uuid references public.accounts (id),
  notes              text,
  active             boolean not null default true,
  created_by         uuid references auth.users (id) default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);

-- ---------------------------------------------------------------------
-- Equipamiento (compras, al contado o en cuotas)
-- ---------------------------------------------------------------------
create table public.equipment (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(trim(name)) > 0),
  partner_id    uuid references public.partners (id),   -- a quién se asigna (ej. notebook de Maru)
  vendor_id     uuid references public.vendors (id),
  category_id   uuid not null references public.categories (id),
  purchase_date date not null,
  total_amount  numeric(15,2) not null check (total_amount > 0),
  currency      char(3) not null default 'ARS' check (currency in ('ARS', 'USD')),
  installments  int not null check (installments between 1 and 120),
  notes         text,
  created_by    uuid references auth.users (id) default auth.uid(),
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Jornadas de rodaje con adicional
-- Cada fila genera (al confirmarse) un adicional. Con criterio
-- "por_rodaje" una fila puede cubrir varios días (shoot_date..end_date).
-- ---------------------------------------------------------------------
create table public.shoot_days (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects (id),
  partner_id    uuid not null references public.partners (id),
  shoot_date    date not null,
  end_date      date,
  rate          numeric(15,2) not null check (rate > 0),  -- importe vigente al registrarla
  currency      char(3) not null check (currency in ('ARS', 'USD')),
  criterion     text check (criterion in ('por_jornada', 'por_rodaje')),
  status        public.shoot_status not null default 'pendiente',
  notes         text,
  obligation_id uuid,
  created_by    uuid not null references auth.users (id),
  created_at    timestamptz not null default now(),
  confirmed_by  uuid references auth.users (id),
  confirmed_at  timestamptz,
  voided_by     uuid references auth.users (id),
  voided_at     timestamptz,
  void_reason   text,
  check (end_date is null or end_date >= shoot_date)
);
create index shoot_days_project_idx on public.shoot_days (project_id);
create index shoot_days_date_idx on public.shoot_days (shoot_date desc);
create unique index shoot_days_one_per_day on public.shoot_days (partner_id, shoot_date) where status <> 'anulada';

-- ---------------------------------------------------------------------
-- Compromisos (obligaciones de pago de Meraki)
-- ---------------------------------------------------------------------
create table public.obligations (
  id                   uuid primary key default gen_random_uuid(),
  number               bigint generated always as identity unique,
  kind                 public.obligation_kind not null,
  description          text not null check (length(trim(description)) > 0),
  partner_id           uuid references public.partners (id),  -- beneficiario (sueldo, adicional) o socio relacionado
  vendor_id            uuid references public.vendors (id),
  project_id           uuid references public.projects (id),
  category_id          uuid not null references public.categories (id),
  currency             char(3) not null default 'ARS' check (currency in ('ARS', 'USD')),
  -- Importe acordado. Null sólo en un sueldo todavía sin acordar (admite adelantos).
  amount               numeric(15,2) check (amount > 0),
  estimated            boolean not null default false,  -- importe estimado: el pago fija el real
  period               date,                            -- sueldos: primer día del mes
  due_date             date,
  accrual_operation_id uuid references public.operations (id),
  recurring_expense_id uuid references public.recurring_expenses (id),
  equipment_id         uuid references public.equipment (id),
  installment_no       int check (installment_no > 0),
  shoot_day_id         uuid unique references public.shoot_days (id),
  default_account_id   uuid references public.accounts (id),
  notes                text,
  created_by           uuid references auth.users (id) default auth.uid(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  voided_by            uuid references auth.users (id),
  voided_at            timestamptz,
  void_reason          text,
  check (amount is not null or kind = 'sueldo'),
  check (kind <> 'sueldo' or (partner_id is not null and period is not null and period = date_trunc('month', period)::date)),
  check (kind <> 'adicional_rodaje' or (partner_id is not null and shoot_day_id is not null)),
  check (kind <> 'cuota' or (equipment_id is not null and installment_no is not null)),
  check (kind <> 'gasto_recurrente' or (recurring_expense_id is not null and due_date is not null))
);
create unique index obligations_one_salary on public.obligations (partner_id, period, currency)
  where kind = 'sueldo' and voided_at is null;
create unique index obligations_recurring_occurrence on public.obligations (recurring_expense_id, due_date)
  where recurring_expense_id is not null;
create unique index obligations_installment on public.obligations (equipment_id, installment_no)
  where equipment_id is not null;
create index obligations_kind_idx on public.obligations (kind, due_date);
create index obligations_partner_idx on public.obligations (partner_id) where partner_id is not null;

alter table public.shoot_days add constraint shoot_days_obligation_fk
  foreign key (obligation_id) references public.obligations (id);

-- Los pagos son operaciones ligadas al compromiso.
alter table public.operations
  add column obligation_id uuid references public.obligations (id),
  add column is_advance    boolean not null default false;
create index operations_obligation_idx on public.operations (obligation_id) where obligation_id is not null;

-- =====================================================================
-- Validaciones
-- =====================================================================
create or replace function public.validate_obligation() returns trigger
language plpgsql set search_path = public as $$
declare cat_kind public.category_kind;
begin
  select kind into cat_kind from public.categories where id = new.category_id;
  if cat_kind is distinct from 'gasto' then
    raise exception 'Un compromiso necesita una categoría de gasto';
  end if;
  if new.period is not null then new.period := date_trunc('month', new.period)::date; end if;
  if tg_op = 'UPDATE' then
    if old.voided_at is not null then
      raise exception 'El compromiso #% está anulado y no se modifica', old.number;
    end if;
    if new.kind <> old.kind or new.currency <> old.currency
       or (new.partner_id is distinct from old.partner_id and old.kind in ('sueldo', 'adicional_rodaje'))
       or new.period is distinct from old.period or new.recurring_expense_id is distinct from old.recurring_expense_id
       or new.equipment_id is distinct from old.equipment_id or new.installment_no is distinct from old.installment_no
       or new.shoot_day_id is distinct from old.shoot_day_id then
      raise exception 'No se puede cambiar el tipo, la moneda ni el origen de un compromiso: anulalo y cargá uno nuevo';
    end if;
    new.number := old.number;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
create trigger obligations_validate before insert or update on public.obligations
  for each row execute function public.validate_obligation();

create or replace function public.protect_no_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'Los registros de % no se borran: se anulan', tg_table_name;
end;
$$;
create trigger obligations_no_delete before delete on public.obligations
  for each row execute function public.protect_no_delete();
create trigger shoot_days_no_delete before delete on public.shoot_days
  for each row execute function public.protect_no_delete();
create trigger equipment_no_delete before delete on public.equipment
  for each row execute function public.protect_no_delete();
create trigger recurring_expenses_no_delete before delete on public.recurring_expenses
  for each row execute function public.protect_no_delete();

create or replace function public.validate_recurring_expense() returns trigger
language plpgsql set search_path = public as $$
declare cat_kind public.category_kind; acc_cur char(3);
begin
  select kind into cat_kind from public.categories where id = new.category_id;
  if cat_kind is distinct from 'gasto' then
    raise exception 'Un gasto recurrente necesita una categoría de gasto';
  end if;
  if new.default_account_id is not null then
    select currency into acc_cur from public.accounts where id = new.default_account_id;
    if acc_cur is distinct from new.currency then
      raise exception 'La cuenta pagadora debe ser en %', new.currency;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    if new.currency <> old.currency and exists (select 1 from public.obligations where recurring_expense_id = new.id) then
      raise exception 'No se puede cambiar la moneda de un gasto recurrente que ya tiene vencimientos: creá otro';
    end if;
    if new.start_date <> old.start_date or new.frequency <> old.frequency then
      if exists (select 1 from public.obligations where recurring_expense_id = new.id) then
        raise exception 'Ya hay vencimientos generados: para cambiar la frecuencia o el primer vencimiento, desactivá este y creá otro';
      end if;
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
create trigger recurring_expenses_validate before insert or update on public.recurring_expenses
  for each row execute function public.validate_recurring_expense();

-- Al cambiar el importe o la categoría de una plantilla, se actualizan los
-- vencimientos que todavía no tienen pagos. Los pagados no se tocan.
-- Si se desactiva o se le pone fin, se anulan los vencimientos futuros sin pagos.
create or replace function public.sync_recurring_expense() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.obligations o
     set amount = new.amount, estimated = new.variable, category_id = new.category_id,
         vendor_id = new.vendor_id, partner_id = new.partner_id, default_account_id = new.default_account_id,
         description = new.name
   where o.recurring_expense_id = new.id and o.voided_at is null
     and not exists (select 1 from public.operations x where x.obligation_id = o.id and x.status <> 'anulado');
  update public.obligations o
     set voided_at = now(), voided_by = auth.uid(),
         void_reason = case when not new.active then 'Gasto recurrente desactivado' else 'Fuera del período del gasto recurrente' end
   where o.recurring_expense_id = new.id and o.voided_at is null
     and (not new.active or (new.end_date is not null and o.due_date > new.end_date))
     and o.due_date >= (now() at time zone 'America/Argentina/Buenos_Aires')::date
     and not exists (select 1 from public.operations x where x.obligation_id = o.id and x.status <> 'anulado');
  return null;
end;
$$;
create trigger recurring_expenses_sync after update on public.recurring_expenses
  for each row execute function public.sync_recurring_expense();

-- =====================================================================
-- Validación de operaciones (reemplaza la de Etapa 2: agrega
-- remuneracion, pago_remuneracion y el vínculo con compromisos).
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
    if new.obligation_id is not null and new.kind not in ('egreso', 'gasto_bolsillo', 'remuneracion', 'pago_remuneracion') then
      raise exception 'Sólo pagos y devengamientos se ligan a un compromiso'; end if;
    if new.is_advance and new.kind <> 'pago_remuneracion' then
      raise exception 'Sólo un pago de sueldo puede ser adelanto'; end if;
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
    when 'remuneracion' then
      if new.from_account_id is not null or new.to_account_id is not null then
        raise exception 'Generar un sueldo o adicional no mueve dinero de ninguna cuenta'; end if;
      if new.partner_id is null or new.obligation_id is null then
        raise exception 'Un sueldo o adicional debe indicar el socio y el compromiso'; end if;
      if cat_kind is distinct from 'gasto' then
        raise exception 'Un sueldo o adicional requiere una categoría de gasto'; end if;
    when 'pago_remuneracion' then
      if new.from_account_id is null or new.to_account_id is not null then
        raise exception 'Un pago de sueldo o adicional requiere la cuenta que pagó'; end if;
      if new.partner_id is null or new.obligation_id is null then
        raise exception 'Un pago de sueldo o adicional debe indicar el socio y el compromiso'; end if;
    when 'reversion' then
      if new.reverses_id is null then
        raise exception 'Una reversión debe indicar la operación que revierte'; end if;
  end case;

  if new.kind not in ('reversion') and new.reverses_id is not null then
    raise exception 'Sólo una reversión puede referenciar otra operación';
  end if;

  -- Facturas y sueldos/adicionales anteriores al inicio se admiten (son saldos
  -- previos) y se contabilizan contra "Saldos de apertura" (ver post_operation).
  if new.kind not in ('apertura', 'reversion', 'ajuste_conciliacion', 'factura', 'remuneracion') then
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

  if new.obligation_id is distinct from old.obligation_id or new.is_advance is distinct from old.is_advance then
    raise exception 'El compromiso de un pago no se cambia: anulalo y registralo de nuevo';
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
-- Motor de asientos (reemplaza el de Etapa 2: agrega remuneraciones)
-- =====================================================================
create or replace function public.post_operation(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  op public.operations;
  entry uuid;
  dr uuid; cr uuid;
  start_date date;
  ob_kind public.obligation_kind;
  payable text;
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

  if op.kind in ('remuneracion', 'pago_remuneracion') then
    select kind into ob_kind from public.obligations where id = op.obligation_id;
    payable := case when ob_kind = 'adicional_rodaje' then 'adicionales_por_pagar' else 'sueldos_por_pagar' end;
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
    when 'remuneracion' then
      -- No toca la caja: reconoce el gasto y la deuda con el socio. Si es de
      -- un período anterior al inicio del registro, va contra "Saldos de apertura".
      select (value #>> '{}')::date into start_date from public.settings where key = 'fecha_inicio';
      if start_date is not null and op.effective_date < start_date then
        dr := public.ledger_id('apertura');
      else
        dr := public.ledger_id('categoria', p_category => op.category_id);
      end if;
      cr := public.ledger_id(payable, p_partner => op.partner_id);
    when 'pago_remuneracion' then
      dr := public.ledger_id(payable, p_partner => op.partner_id);
      cr := public.ledger_id('fondos', p_account => op.from_account_id);
  end case;

  insert into public.journal_lines (entry_id, ledger_account_id, currency, debit, credit)
  values (entry, dr, op.currency, op.amount, 0), (entry, cr, op.currency, 0, op.amount);
  perform public.post_fee(entry, op);
  return entry;
end;
$$;

-- =====================================================================
-- Anulación (reemplaza la de Etapa 2): la reversión conserva el vínculo
-- con el compromiso. Un devengamiento de sueldo/adicional no se anula
-- desde Movimientos: se corrige desde Sueldos o Rodajes.
-- =====================================================================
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

  if op.kind = 'remuneracion' and coalesce(current_setting('meraki.internal', true), '') <> 'on' then
    raise exception 'Un sueldo o adicional generado se corrige desde Sueldos o Rodajes, no desde Movimientos';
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
  if coalesce(current_setting('meraki.internal', true), '') <> 'on' then
    perform public.require('anular_confirmados');
  end if;
  if op.kind = 'reversion' then
    raise exception 'Una reversión no se revierte: registrá la operación correcta de nuevo';
  end if;

  insert into public.operations (kind, status, effective_date, amount, currency, amount_to, currency_to, fee_amount, description,
      from_account_id, to_account_id, partner_id, category_id, counterparty, project_id, vendor_id, invoice_id, obligation_id,
      reverses_id, void_reason, created_by, confirmed_by, confirmed_at)
  values ('reversion', 'confirmado', coalesce(p_date, current_date), op.amount, op.currency, op.amount_to, op.currency_to, op.fee_amount,
      'Reversión de #' || op.number || ': ' || op.description,
      op.to_account_id, op.from_account_id, op.partner_id, op.category_id, op.counterparty, op.project_id, op.vendor_id, op.invoice_id,
      op.obligation_id, op.id, trim(p_reason), auth.uid(), auth.uid(), now())
  returning id into rev;

  perform public.post_operation(rev);

  update public.operations
     set status = 'anulado', voided_by = auth.uid(), voided_at = now(), void_reason = trim(p_reason)
   where id = p_id;
  return rev;
end;
$$;

-- create_operation no crea devengamientos ni pagos de remuneraciones.
create or replace function public.guard_operation_kind() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.kind in ('remuneracion', 'pago_remuneracion')
     and coalesce(current_setting('meraki.internal', true), '') <> 'on' then
    raise exception 'Los sueldos y adicionales se registran desde Sueldos o Rodajes';
  end if;
  if new.obligation_id is not null and new.kind in ('egreso', 'gasto_bolsillo')
     and coalesce(current_setting('meraki.internal', true), '') <> 'on' then
    raise exception 'Los pagos de compromisos se registran desde Compromisos';
  end if;
  return new;
end;
$$;
create trigger operations_guard_kind before insert on public.operations
  for each row execute function public.guard_operation_kind();

-- =====================================================================
-- Funciones internas
-- =====================================================================
create or replace function public.internal_on() returns void
language sql set search_path = public as $$ select set_config('meraki.internal', 'on', true); $$;
create or replace function public.internal_off() returns void
language sql set search_path = public as $$ select set_config('meraki.internal', '', true); $$;

create or replace function public.my_partner() returns uuid
language sql stable security definer set search_path = public as $$
  select partner_id from public.members where user_id = auth.uid() and active;
$$;

create or replace function public.check_amount(p numeric, p_label text default 'El importe') returns void
language plpgsql immutable set search_path = public as $$
begin
  if p is null or p <= 0 or round(p, 2) <> p then
    raise exception '% debe ser positivo y con hasta dos decimales', p_label;
  end if;
end;
$$;

create or replace function public.category_by_name(p_name text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.categories where kind = 'gasto' and name = p_name limit 1;
$$;

-- Lo pagado (pagos confirmados) de un compromiso.
create or replace function public.obligation_paid(p_obligation uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0)::numeric(15,2) from public.operations
   where obligation_id = p_obligation and status::text = 'confirmado'
     and kind::text in ('egreso', 'gasto_bolsillo', 'pago_remuneracion');
$$;

-- Genera (o rehace) el devengamiento de un sueldo o adicional.
create or replace function public.accrue_obligation(p_obligation uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare
  ob public.obligations;
  op_id uuid;
begin
  select * into ob from public.obligations where id = p_obligation for update;
  perform public.internal_on();
  if ob.accrual_operation_id is not null then
    perform public.void_operation(ob.accrual_operation_id, 'Cambio del importe acordado', null);
  end if;
  if ob.amount is not null and ob.voided_at is null then
    insert into public.operations (kind, status, effective_date, amount, currency, description,
        partner_id, category_id, obligation_id, created_by)
    values ('remuneracion', 'borrador', p_date, ob.amount, ob.currency, ob.description,
        ob.partner_id, ob.category_id, ob.id, auth.uid())
    returning id into op_id;
    perform public.post_operation(op_id);
    update public.operations set status = 'confirmado', confirmed_by = auth.uid(), confirmed_at = now() where id = op_id;
  end if;
  update public.obligations set accrual_operation_id = op_id where id = ob.id;
  perform public.internal_off();
end;
$$;

-- =====================================================================
-- API: sueldos
-- =====================================================================

-- Devuelve (y crea si no existe) el sueldo de un socio en un período.
-- Sin importe acordado admite adelantos. Cualquier socio puede abrirlo.
create or replace function public.ensure_salary(p_partner_id uuid, p_period date, p_currency char(3) default 'ARS')
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
  per date := date_trunc('month', p_period)::date;
  pname text;
begin
  perform public.require('member');
  select name into pname from public.partners where id = p_partner_id;
  if pname is null then raise exception 'Socio inexistente'; end if;
  if p_period is null then raise exception 'Indicá el período'; end if;
  select id into v from public.obligations
   where kind = 'sueldo' and partner_id = p_partner_id and period = per and currency = coalesce(p_currency, 'ARS')
     and voided_at is null;
  if v is null then
    insert into public.obligations (kind, description, partner_id, category_id, currency, period, due_date, created_by)
    values ('sueldo', 'Sueldo ' || pname || ' ' || to_char(per, 'MM/YYYY'), p_partner_id,
            public.category_by_name('Sueldos'), coalesce(p_currency, 'ARS'), per,
            (per + interval '1 month - 1 day')::date, auth.uid())
    returning id into v;
  end if;
  return v;
end;
$$;

-- Fija (o corrige) el sueldo acordado de un socio para un período.
-- Requiere el permiso "gestionar_sueldos". Si ya estaba devengado con otro
-- importe, se revierte el devengamiento anterior y se genera el nuevo.
create or replace function public.set_salary(p_partner_id uuid, p_period date, p_amount numeric,
                                             p_currency char(3) default 'ARS', p_notes text default null,
                                             p_due_date date default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
  ob public.obligations;
  start_date date;
begin
  perform public.require('gestionar_sueldos');
  perform public.check_amount(p_amount, 'El sueldo');
  select (value #>> '{}')::date into start_date from public.settings where key = 'fecha_inicio';
  if start_date is not null and date_trunc('month', p_period)::date < date_trunc('month', start_date)::date then
    perform public.require('registrar_apertura');
  end if;
  v := public.ensure_salary(p_partner_id, p_period, p_currency);
  select * into ob from public.obligations where id = v for update;
  update public.obligations
     set amount = p_amount, notes = coalesce(nullif(trim(p_notes), ''), notes),
         due_date = coalesce(p_due_date, due_date)
   where id = v;
  if ob.amount is distinct from p_amount or ob.accrual_operation_id is null then
    perform public.accrue_obligation(v, ob.period);
  end if;
  return v;
end;
$$;

-- =====================================================================
-- API: adicional por rodaje
-- =====================================================================

-- Registra un rodaje (uno o varios días) del beneficiario del adicional.
-- Con varios días aplica el criterio configurado: una jornada por día o un
-- adicional por rodaje. Si quien lo carga puede confirmarlo, queda confirmado.
create or replace function public.register_shoot(p_project_id uuid, p_start date, p_end date default null,
                                                 p_notes text default null, p_confirm boolean default true)
returns int
language plpgsql security definer set search_path = public as $$
declare
  cfg jsonb;
  ben uuid;
  v_rate numeric;
  v_cur char(3);
  crit text;
  days int;
  d date;
  sid uuid;
  n int := 0;
  prj public.projects;
begin
  perform public.require('member');
  select value into cfg from public.settings where key = 'adicional_rodaje';
  ben := nullif(cfg ->> 'beneficiario', '')::uuid;
  v_rate := nullif(cfg ->> 'importe', '')::numeric;
  v_cur := coalesce(cfg ->> 'moneda', 'ARS');
  crit := nullif(cfg ->> 'criterio', '');
  if ben is null then raise exception 'Configurá quién cobra el adicional por rodaje'; end if;
  if v_rate is null or v_rate <= 0 then
    raise exception 'Todavía no está configurado el importe del adicional por rodaje (Configuración)'; end if;
  select * into prj from public.projects where id = p_project_id;
  if not found then raise exception 'Elegí el proyecto del rodaje'; end if;
  if prj.status = 'cancelado' then raise exception 'El proyecto está cancelado'; end if;
  if p_start is null then raise exception 'Indicá la fecha del rodaje'; end if;
  if p_end is not null and p_end < p_start then raise exception 'La fecha de fin no puede ser anterior al inicio'; end if;
  days := coalesce(p_end, p_start) - p_start + 1;
  if days > 31 then raise exception 'Un rodaje de más de 31 días: cargalo por partes'; end if;
  if days > 1 and crit is null then
    raise exception 'Todavía no se definió cómo se cuentan los rodajes de varios días. Elegilo en Configuración o cargá cada día por separado.';
  end if;

  if days = 1 or crit = 'por_jornada' then
    for d in select generate_series(p_start, coalesce(p_end, p_start), interval '1 day')::date loop
      if exists (select 1 from public.shoot_days where partner_id = ben and status <> 'anulada'
                  and d between shoot_date and coalesce(end_date, shoot_date)) then
        raise exception 'Ya hay una jornada registrada el %', to_char(d, 'DD/MM/YYYY');
      end if;
      insert into public.shoot_days (project_id, partner_id, shoot_date, rate, currency, criterion, notes, created_by)
      values (prj.id, ben, d, v_rate, v_cur, case when days > 1 then crit end, nullif(trim(p_notes), ''), auth.uid())
      returning id into sid;
      n := n + 1;
      if p_confirm and public.can_confirm_shoot(sid) then perform public.confirm_shoot_day(sid); end if;
    end loop;
  else
    if exists (select 1 from public.shoot_days where partner_id = ben and status <> 'anulada'
                and daterange(shoot_date, coalesce(end_date, shoot_date), '[]') && daterange(p_start, p_end, '[]')) then
      raise exception 'Ya hay jornadas registradas entre esas fechas';
    end if;
    insert into public.shoot_days (project_id, partner_id, shoot_date, end_date, rate, currency, criterion, notes, created_by)
    values (prj.id, ben, p_start, p_end, v_rate, v_cur, crit, nullif(trim(p_notes), ''), auth.uid())
    returning id into sid;
    n := 1;
    if p_confirm and public.can_confirm_shoot(sid) then perform public.confirm_shoot_day(sid); end if;
  end if;
  return n;
end;
$$;

-- Confirma la participación: lo hace un administrador o un socio distinto
-- del beneficiario (control de cuatro ojos).
create or replace function public.can_confirm_shoot(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.can('configurar_adicional') or (
    public.is_member() and public.my_partner() is not null
    and public.my_partner() is distinct from (select partner_id from public.shoot_days where id = p_id));
$$;

create or replace function public.confirm_shoot_day(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s public.shoot_days;
  prj_name text;
  ob uuid;
begin
  perform public.require('member');
  select * into s from public.shoot_days where id = p_id for update;
  if not found then raise exception 'Jornada inexistente'; end if;
  if s.status <> 'pendiente' then raise exception 'La jornada ya está %', s.status; end if;
  if not public.can_confirm_shoot(p_id) then
    raise exception 'Acceso denegado: la participación la confirma un administrador u otro socio' using errcode = '42501';
  end if;
  select name into prj_name from public.projects where id = s.project_id;
  -- Cada fila es una jornada (o un rodaje entero con criterio por_rodaje): un adicional.
  insert into public.obligations (kind, description, partner_id, project_id, category_id, currency, amount, due_date,
                                  shoot_day_id, created_by)
  values ('adicional_rodaje',
          'Adicional rodaje ' || prj_name || ' · ' || to_char(s.shoot_date, 'DD/MM/YYYY')
            || coalesce(' al ' || to_char(s.end_date, 'DD/MM/YYYY'), ''),
          s.partner_id, s.project_id, public.category_by_name('Adicionales'), s.currency, s.rate,
          coalesce(s.end_date, s.shoot_date), p_id, auth.uid())
  returning id into ob;
  update public.shoot_days set status = 'confirmada', confirmed_by = auth.uid(), confirmed_at = now(), obligation_id = ob
   where id = p_id;
  perform public.accrue_obligation(ob, s.shoot_date);
  return ob;
end;
$$;

-- Anula una jornada. Pendiente: quien la cargó o un admin. Confirmada: se
-- anula su adicional (sin pagos) y se revierte el devengamiento; requiere
-- el permiso de anular confirmados.
create or replace function public.void_shoot_day(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shoot_days;
begin
  perform public.require('member');
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'Indicá el motivo de la anulación'; end if;
  select * into s from public.shoot_days where id = p_id for update;
  if not found then raise exception 'Jornada inexistente'; end if;
  if s.status = 'anulada' then raise exception 'La jornada ya está anulada'; end if;
  if s.status = 'pendiente' then
    if s.created_by <> auth.uid() and not public.is_admin() then
      raise exception 'Acceso denegado: sólo quien la cargó o un administrador la descarta' using errcode = '42501';
    end if;
  else
    perform public.void_obligation(s.obligation_id, p_reason);
  end if;
  update public.shoot_days set status = 'anulada', voided_by = auth.uid(), voided_at = now(), void_reason = trim(p_reason)
   where id = p_id;
end;
$$;

-- =====================================================================
-- API: compromisos
-- =====================================================================

-- Alta de un vencimiento de proveedor (u otro pago a tercero).
create or replace function public.create_vendor_obligation(
  p_vendor_id uuid, p_description text, p_amount numeric, p_currency char(3), p_due_date date,
  p_category_id uuid default null, p_project_id uuid default null, p_notes text default null,
  p_default_account_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid; prj_cur char(3);
begin
  perform public.require('member');
  perform public.check_amount(p_amount);
  if p_vendor_id is null then raise exception 'Indicá el proveedor'; end if;
  if p_project_id is not null then
    select currency into prj_cur from public.projects where id = p_project_id;
  end if;
  insert into public.obligations (kind, description, vendor_id, project_id, category_id, currency, amount, due_date,
                                  notes, default_account_id, created_by)
  values ('proveedor', trim(p_description), p_vendor_id, p_project_id,
          coalesce(p_category_id, public.category_by_name('Costos de producción')), coalesce(p_currency, 'ARS'),
          p_amount, p_due_date, nullif(trim(p_notes), ''), p_default_account_id, auth.uid())
  returning id into v;
  return v;
end;
$$;

-- Corrige importe, vencimiento o descripción de un compromiso que no es
-- sueldo ni adicional (esos se corrigen desde su pantalla). El importe no
-- puede quedar por debajo de lo ya pagado. Quien lo cargó o un admin.
create or replace function public.update_obligation(p_id uuid, p_amount numeric, p_due_date date,
                                                    p_description text default null, p_notes text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare ob public.obligations; paid numeric;
begin
  perform public.require('member');
  select * into ob from public.obligations where id = p_id for update;
  if not found then raise exception 'Compromiso inexistente'; end if;
  if ob.voided_at is not null then raise exception 'El compromiso está anulado'; end if;
  if ob.kind in ('sueldo', 'adicional_rodaje') then
    raise exception 'Los sueldos se corrigen desde Sueldos y los adicionales desde Rodajes';
  end if;
  if ob.created_by is distinct from auth.uid() and not public.is_admin() then
    raise exception 'Acceso denegado: lo corrige quien lo cargó o un administrador' using errcode = '42501';
  end if;
  perform public.check_amount(p_amount);
  paid := public.obligation_paid(p_id);
  if p_amount < paid then
    raise exception 'Ya se pagaron % %: el importe no puede ser menor', paid, ob.currency;
  end if;
  update public.obligations
     set amount = p_amount, due_date = p_due_date,
         description = coalesce(nullif(trim(p_description), ''), description),
         notes = coalesce(nullif(trim(p_notes), ''), notes)
   where id = p_id;
end;
$$;

-- Anula un compromiso sin pagos vigentes. Si estaba devengado (sueldo o
-- adicional) se revierte el devengamiento, y hace falta el permiso de
-- anular confirmados. Los demás: quien lo cargó o un admin.
create or replace function public.void_obligation(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare ob public.obligations;
begin
  perform public.require('member');
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'Indicá el motivo de la anulación'; end if;
  select * into ob from public.obligations where id = p_id for update;
  if not found then raise exception 'Compromiso inexistente'; end if;
  if ob.voided_at is not null then raise exception 'El compromiso #% ya está anulado', ob.number; end if;
  if exists (select 1 from public.operations where obligation_id = p_id and status <> 'anulado'
              and kind::text in ('egreso', 'gasto_bolsillo', 'pago_remuneracion')) then
    raise exception 'El compromiso tiene pagos registrados: anulá primero los pagos';
  end if;
  if ob.accrual_operation_id is not null then
    perform public.require('anular_confirmados');
    perform public.internal_on();
    perform public.void_operation(ob.accrual_operation_id, trim(p_reason), null);
    perform public.internal_off();
  elsif ob.kind = 'sueldo' then
    perform public.require('gestionar_sueldos');
  elsif ob.created_by is distinct from auth.uid() and not public.is_admin() then
    raise exception 'Acceso denegado: lo anula quien lo cargó o un administrador' using errcode = '42501';
  end if;
  update public.obligations set voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason)
   where id = p_id;
  if ob.kind = 'adicional_rodaje' then
    update public.shoot_days set status = 'anulada', voided_by = auth.uid(), voided_at = now(), void_reason = trim(p_reason)
     where id = ob.shoot_day_id and status <> 'anulada';
  end if;
end;
$$;

-- Registra un pago (total o parcial) de un compromiso.
--   Sueldos y adicionales: sale de una cuenta de Meraki (pago_remuneracion).
--     Un sueldo sin importe acordado sólo admite adelantos.
--   Cuotas, recurrentes y proveedores: egreso desde una cuenta, o gasto de
--     bolsillo si lo pagó un socio con dinero propio (queda el reintegro).
--     Si el importe era estimado, el pago fija el importe real.
-- Lo registra un admin, el custodio de la cuenta que pagó, el socio que
-- pagó de su bolsillo o el beneficiario del sueldo/adicional.
create or replace function public.pay_obligation(
  p_obligation_id uuid, p_amount numeric, p_date date,
  p_from_account_id uuid default null, p_out_of_pocket_partner_id uuid default null,
  p_description text default null, p_is_advance boolean default false)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  ob public.obligations;
  acc public.accounts;
  me uuid := public.my_partner();
  paid numeric;
  accrued boolean;
  op_id uuid;
  descr text;
begin
  perform public.require('member');
  perform public.check_amount(p_amount);
  if p_date is null then raise exception 'Indicá la fecha del pago'; end if;
  select * into ob from public.obligations where id = p_obligation_id for update;
  if not found then raise exception 'Compromiso inexistente'; end if;
  if ob.voided_at is not null then raise exception 'El compromiso #% está anulado', ob.number; end if;
  accrued := ob.kind in ('sueldo', 'adicional_rodaje');

  if (p_from_account_id is null) = (p_out_of_pocket_partner_id is null) then
    raise exception 'Indicá desde qué cuenta se pagó, o qué socio lo pagó con dinero propio';
  end if;
  if p_out_of_pocket_partner_id is not null and accrued then
    raise exception 'Un sueldo o adicional se paga desde una cuenta de Meraki';
  end if;
  if p_from_account_id is not null then
    select * into acc from public.accounts where id = p_from_account_id;
    if not found then raise exception 'Cuenta inexistente'; end if;
    if not acc.active then raise exception 'La cuenta % está inactiva', acc.name; end if;
    if acc.currency <> ob.currency then
      raise exception 'El compromiso es en % y la cuenta % es en %', ob.currency, acc.name, acc.currency;
    end if;
  end if;

  if not public.is_admin()
     and me is distinct from acc.partner_id
     and me is distinct from p_out_of_pocket_partner_id
     and not (accrued and me is not distinct from ob.partner_id) then
    raise exception 'Acceso denegado: el pago lo registra quien tiene la cuenta que pagó, el socio que pagó o el beneficiario'
      using errcode = '42501';
  end if;

  paid := public.obligation_paid(ob.id);
  if ob.amount is null then
    if ob.kind <> 'sueldo' then raise exception 'El compromiso no tiene importe'; end if;
    p_is_advance := true;  -- sin sueldo acordado, todo pago es adelanto
  elsif not ob.estimated and paid + p_amount > ob.amount then
    raise exception 'El pago supera lo pendiente del compromiso #% (pendiente: % %)',
      ob.number, ob.amount - paid, ob.currency;
  end if;
  if p_is_advance and ob.kind <> 'sueldo' then raise exception 'Sólo un sueldo admite adelantos'; end if;

  descr := coalesce(nullif(trim(p_description), ''),
                    case when p_is_advance then 'Adelanto · ' else 'Pago · ' end || ob.description);

  perform public.internal_on();
  if accrued then
    insert into public.operations (kind, status, effective_date, amount, currency, description,
        from_account_id, partner_id, obligation_id, is_advance, created_by)
    values ('pago_remuneracion', 'borrador', p_date, p_amount, ob.currency, descr,
        acc.id, ob.partner_id, ob.id, coalesce(p_is_advance, false), auth.uid())
    returning id into op_id;
  else
    insert into public.operations (kind, status, effective_date, amount, currency, description,
        from_account_id, partner_id, category_id, counterparty, project_id, vendor_id, obligation_id, created_by)
    values (case when p_out_of_pocket_partner_id is not null then 'gasto_bolsillo'::public.operation_kind
                 else 'egreso'::public.operation_kind end,
        'borrador', p_date, p_amount, ob.currency, descr,
        acc.id, p_out_of_pocket_partner_id, ob.category_id,
        (select name from public.vendors where id = ob.vendor_id), ob.project_id, ob.vendor_id, ob.id, auth.uid())
    returning id into op_id;
  end if;
  perform public.internal_off();
  perform public.confirm_operation(op_id);

  -- Importe estimado: el pago fija el importe real.
  if ob.estimated then
    update public.obligations set amount = paid + p_amount, estimated = false where id = ob.id;
  end if;
  return op_id;
end;
$$;

-- Genera los vencimientos de gastos recurrentes hasta p_until (por defecto,
-- fin del mes siguiente). Es idempotente: no duplica ni regenera anulados.
create or replace function public.generate_recurring_obligations(p_until date default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  r public.recurring_expenses;
  until_d date := coalesce(p_until,
    (date_trunc('month', (now() at time zone 'America/Argentina/Buenos_Aires')::date) + interval '2 months - 1 day')::date);
  step int;
  k int;
  d date;
  n int := 0;
begin
  perform public.require('member');
  for r in select * from public.recurring_expenses where active loop
    step := case r.frequency when 'mensual' then 1 when 'bimestral' then 2 when 'trimestral' then 3
                             when 'semestral' then 6 else 12 end;
    k := 0;
    loop
      d := (r.start_date + make_interval(months => k * step))::date;
      exit when d > until_d or (r.end_date is not null and d > r.end_date) or k > 600;
      insert into public.obligations (kind, description, partner_id, vendor_id, category_id, currency, amount,
                                      estimated, due_date, recurring_expense_id, default_account_id, created_by)
      values ('gasto_recurrente', r.name, r.partner_id, r.vendor_id, r.category_id, r.currency, r.amount,
              r.variable, d, r.id, r.default_account_id, auth.uid())
      on conflict (recurring_expense_id, due_date) where recurring_expense_id is not null do nothing;
      if found then n := n + 1; end if;
      k := k + 1;
    end loop;
  end loop;
  return n;
end;
$$;

-- Alta de equipamiento: cada cuota futura queda como compromiso (no como
-- egreso). Si no se indica el importe de cuota, se divide el total en partes
-- iguales y la última absorbe el redondeo. Con 1 cuota es una compra al contado.
create or replace function public.create_equipment(
  p_name text, p_purchase_date date, p_total numeric, p_currency char(3), p_installments int,
  p_first_due date, p_installment_amount numeric default null, p_partner_id uuid default null,
  p_vendor_id uuid default null, p_category_id uuid default null, p_notes text default null,
  p_default_account_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  eq uuid;
  cat uuid := coalesce(p_category_id, public.category_by_name('Cuotas'));
  base numeric(15,2);
  amt numeric(15,2);
  i int;
begin
  perform public.require('member');
  perform public.check_amount(p_total, 'El precio total');
  if p_installments is null or p_installments < 1 or p_installments > 120 then
    raise exception 'La cantidad de cuotas debe estar entre 1 y 120'; end if;
  if p_installment_amount is not null then perform public.check_amount(p_installment_amount, 'El importe de la cuota'); end if;
  if p_first_due is null then raise exception 'Indicá el vencimiento de la primera cuota'; end if;
  if p_purchase_date is null then raise exception 'Indicá la fecha de compra'; end if;

  insert into public.equipment (name, partner_id, vendor_id, category_id, purchase_date, total_amount, currency,
                                installments, notes, created_by)
  values (trim(p_name), p_partner_id, p_vendor_id, cat, p_purchase_date, p_total, coalesce(p_currency, 'ARS'),
          p_installments, nullif(trim(p_notes), ''), auth.uid())
  returning id into eq;

  base := coalesce(p_installment_amount, trunc(p_total / p_installments, 2));
  for i in 1 .. p_installments loop
    amt := case when p_installment_amount is null and i = p_installments
                then p_total - base * (p_installments - 1) else base end;
    insert into public.obligations (kind, description, partner_id, vendor_id, category_id, currency, amount, due_date,
                                    equipment_id, installment_no, default_account_id, created_by)
    values ('cuota', trim(p_name) || case when p_installments > 1 then ' · cuota ' || i || '/' || p_installments else '' end,
            p_partner_id, p_vendor_id, cat, coalesce(p_currency, 'ARS'), amt,
            (p_first_due + make_interval(months => i - 1))::date, eq, i, p_default_account_id, auth.uid());
  end loop;
  return eq;
end;
$$;

-- =====================================================================
-- Vistas (respetan RLS de quien consulta). Los valores nuevos del enum
-- de operaciones se comparan como texto (ver encabezado).
-- =====================================================================
create view public.v_obligations with (security_invoker = true) as
select o.*,
       pa.name as partner_name, v.name as vendor_name, pr.name as project_name, c.name as category_name,
       e.name as equipment_name, e.installments as equipment_installments,
       coalesce(pay.paid, 0)::numeric(15,2) as paid,
       coalesce(pay.advances, 0)::numeric(15,2) as advances,
       coalesce(pay.payments, 0) as payments,
       pay.last_paid_on,
       (case when o.voided_at is not null or o.amount is null then 0
             else greatest(o.amount - coalesce(pay.paid, 0), 0) end)::numeric(15,2) as pending,
       (case when o.amount is null then 0 else greatest(coalesce(pay.paid, 0) - o.amount, 0) end)::numeric(15,2) as overpaid,
       case
         when o.voided_at is not null then 'anulado'
         when o.amount is null then 'a_definir'
         when coalesce(pay.paid, 0) >= o.amount then 'pagado'
         when o.due_date is not null and o.due_date < (now() at time zone 'America/Argentina/Buenos_Aires')::date then 'vencido'
         when coalesce(pay.paid, 0) > 0 then 'parcial'
         else 'pendiente'
       end as state
  from public.obligations o
  join public.categories c on c.id = o.category_id
  left join public.partners pa on pa.id = o.partner_id
  left join public.vendors v on v.id = o.vendor_id
  left join public.projects pr on pr.id = o.project_id
  left join public.equipment e on e.id = o.equipment_id
  left join lateral (
    select sum(x.amount) as paid,
           sum(x.amount) filter (where x.is_advance) as advances,
           count(*) as payments,
           max(x.effective_date) as last_paid_on
      from public.operations x
     where x.obligation_id = o.id and x.status::text = 'confirmado'
       and x.kind::text in ('egreso', 'gasto_bolsillo', 'pago_remuneracion')) pay on true;

-- Compromisos pendientes por tipo y moneda (para Inicio).
create view public.v_commitments_summary with (security_invoker = true) as
select o.kind::text as kind, o.currency,
       sum(o.pending)::numeric(15,2) as pending,
       sum(o.pending) filter (where o.due_date is null
                                 or o.due_date <= (now() at time zone 'America/Argentina/Buenos_Aires')::date + 30)::numeric(15,2) as due_30d,
       count(*) filter (where o.pending > 0) as items,
       count(*) filter (where o.state = 'vencido') as overdue
  from public.v_obligations o
 where o.voided_at is null and o.pending > 0
 group by o.kind, o.currency
union all
select 'reintegro', p.currency, sum(p.reimbursements_due)::numeric(15,2), sum(p.reimbursements_due)::numeric(15,2),
       count(*) filter (where p.reimbursements_due > 0), 0
  from public.v_partner_positions p where p.reimbursements_due > 0
 group by p.currency
union all
select 'prestamo', p.currency, sum(p.loans_due)::numeric(15,2), 0::numeric(15,2),
       count(*) filter (where p.loans_due > 0), 0
  from public.v_partner_positions p where p.loans_due > 0
 group by p.currency;

-- Lo que Meraki le debe a cada socio, por moneda.
create view public.v_partner_dues with (security_invoker = true) as
select p.partner_id, p.name, p.currency,
       coalesce((select sum(o.pending) from public.v_obligations o
                  where o.partner_id = p.partner_id and o.currency = p.currency and o.kind = 'sueldo'), 0)::numeric(15,2) as salaries_due,
       coalesce((select sum(o.overpaid) from public.v_obligations o
                  where o.partner_id = p.partner_id and o.currency = p.currency and o.kind = 'sueldo' and o.voided_at is null), 0)::numeric(15,2) as salaries_overpaid,
       coalesce((select sum(o.advances) from public.v_obligations o
                  where o.partner_id = p.partner_id and o.currency = p.currency and o.kind = 'sueldo'
                    and o.amount is null and o.voided_at is null), 0)::numeric(15,2) as advances_unassigned,
       coalesce((select sum(o.pending) from public.v_obligations o
                  where o.partner_id = p.partner_id and o.currency = p.currency and o.kind = 'adicional_rodaje'), 0)::numeric(15,2) as extras_due,
       p.reimbursements_due, p.loans_due,
       (coalesce((select sum(o.pending) from public.v_obligations o
                   where o.partner_id = p.partner_id and o.currency = p.currency and o.kind in ('sueldo', 'adicional_rodaje')), 0)
        + p.reimbursements_due + p.loans_due)::numeric(15,2) as total_due
  from public.v_partner_positions p;

-- Jornadas de rodaje con su adicional.
create view public.v_shoot_days with (security_invoker = true) as
select s.*, pr.name as project_name, pa.name as partner_name,
       (coalesce(s.end_date, s.shoot_date) - s.shoot_date + 1) as days,
       o.number as obligation_number, o.amount as extra_amount, o.paid, o.pending, o.state as obligation_state
  from public.shoot_days s
  join public.projects pr on pr.id = s.project_id
  join public.partners pa on pa.id = s.partner_id
  left join public.v_obligations o on o.id = s.obligation_id;

-- Equipamiento con el saldo de su financiación.
create view public.v_equipment with (security_invoker = true) as
select e.*, pa.name as partner_name, v.name as vendor_name,
       coalesce(sum(o.amount) filter (where o.voided_at is null), 0)::numeric(15,2) as installments_total,
       coalesce(sum(o.paid), 0)::numeric(15,2) as paid,
       coalesce(sum(o.pending), 0)::numeric(15,2) as pending,
       count(*) filter (where o.state = 'pagado') as installments_paid,
       min(o.due_date) filter (where o.pending > 0) as next_due_date
  from public.equipment e
  left join public.partners pa on pa.id = e.partner_id
  left join public.vendors v on v.id = e.vendor_id
  left join public.v_obligations o on o.equipment_id = e.id
 group by e.id, pa.name, v.name;

-- =====================================================================
-- Seguridad
-- =====================================================================
alter table public.recurring_expenses enable row level security;
alter table public.equipment          enable row level security;
alter table public.shoot_days         enable row level security;
alter table public.obligations        enable row level security;

create policy members_read on public.recurring_expenses for select to authenticated using (public.is_member());
create policy members_read on public.equipment          for select to authenticated using (public.is_member());
create policy members_read on public.shoot_days         for select to authenticated using (public.is_member());
create policy members_read on public.obligations        for select to authenticated using (public.is_member());

-- Las plantillas de gastos recurrentes las da de alta y edita cualquier
-- socio (la app pide doble confirmación). Lo demás, sólo mediante funciones.
create policy members_insert on public.recurring_expenses for insert to authenticated with check (public.is_member());
create policy members_update on public.recurring_expenses for update to authenticated
  using (public.is_member()) with check (public.is_member());
revoke delete on public.recurring_expenses, public.equipment, public.shoot_days, public.obligations from authenticated;

-- Sólo el administrador cambia el parámetro del adicional (además de RLS de settings).
create or replace function public.protect_settings() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.key = 'adicional_rodaje' and auth.uid() is not null then
    if not (public.is_admin() or public.can('configurar_adicional')) then
      raise exception 'Acceso denegado: falta el permiso "configurar_adicional"' using errcode = '42501';
    end if;
    if nullif(new.value ->> 'importe', '') is not null
       and ((new.value ->> 'importe')::numeric <= 0 or round((new.value ->> 'importe')::numeric, 2) <> (new.value ->> 'importe')::numeric) then
      raise exception 'El importe del adicional debe ser positivo y con hasta dos decimales';
    end if;
    if coalesce(new.value ->> 'moneda', 'ARS') not in ('ARS', 'USD') then raise exception 'Moneda inválida'; end if;
    if nullif(new.value ->> 'criterio', '') is not null and new.value ->> 'criterio' not in ('por_jornada', 'por_rodaje') then
      raise exception 'Criterio inválido';
    end if;
  end if;
  return new;
end;
$$;
create trigger settings_protect before insert or update on public.settings
  for each row execute function public.protect_settings();

-- Quien tenga "configurar_adicional" (sin ser admin) puede editar sólo esa fila.
create policy adicional_write on public.settings for update to authenticated
  using (key = 'adicional_rodaje' and public.can('configurar_adicional'))
  with check (key = 'adicional_rodaje' and public.can('configurar_adicional'));

do $$
declare t text;
begin
  foreach t in array array['recurring_expenses', 'equipment', 'shoot_days', 'obligations'] loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function public.audit_row()', t || '_audit', t);
  end loop;
end;
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.ensure_salary(uuid, date, char),
  public.set_salary(uuid, date, numeric, char, text, date),
  public.register_shoot(uuid, date, date, text, boolean),
  public.can_confirm_shoot(uuid),
  public.confirm_shoot_day(uuid),
  public.void_shoot_day(uuid, text),
  public.create_vendor_obligation(uuid, text, numeric, char, date, uuid, uuid, text, uuid),
  public.update_obligation(uuid, numeric, date, text, text),
  public.void_obligation(uuid, text),
  public.pay_obligation(uuid, numeric, date, uuid, uuid, text, boolean),
  public.generate_recurring_obligations(date),
  public.create_equipment(text, date, numeric, char, int, date, numeric, uuid, uuid, uuid, text, uuid),
  public.my_partner()
to authenticated;
revoke execute on function
  public.validate_obligation(), public.validate_recurring_expense(), public.sync_recurring_expense(),
  public.protect_no_delete(), public.guard_operation_kind(), public.protect_settings(),
  public.internal_on(), public.internal_off(), public.accrue_obligation(uuid, date),
  public.obligation_paid(uuid), public.category_by_name(text), public.check_amount(numeric, text),
  public.validate_operation(), public.protect_operation(), public.post_operation(uuid)
from public, anon, authenticated;
