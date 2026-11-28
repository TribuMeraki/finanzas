-- =====================================================================
-- Meraki Finanzas — Etapa 1: núcleo financiero
-- Socios, cuentas, movimientos, libro mayor de doble partida,
-- conciliación, auditoría y reversión en lugar de borrado.
--
-- Principios:
--   * Los saldos NUNCA se guardan: se calculan desde el libro mayor,
--     que sólo tiene asientos de operaciones confirmadas.
--   * Los importes son numeric(15,2) y siempre positivos; el sentido
--     lo dan las cuentas de origen y destino.
--   * Multimoneda (ARS y USD): cada cuenta tiene una sola moneda, cada
--     operación y cada línea del mayor llevan moneda explícita, y los
--     asientos se equilibran por moneda. El cambio USD→ARS no es ingreso
--     ni gasto: pasa por la cuenta puente "Cambio de moneda".
--   * Las operaciones financieras se escriben sólo mediante funciones
--     (RPC) que validan permisos y generan asientos equilibrados.
--   * Lo confirmado no se borra ni se edita: se revierte con un
--     asiento espejo y queda todo en el historial.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.member_role as enum ('admin', 'socio');

create type public.operation_kind as enum (
  'apertura',            -- saldo inicial de una cuenta
  'ingreso',             -- cobro de cliente u otro ingreso
  'egreso',              -- gasto o pago a proveedor desde la caja común
  'transferencia',       -- entre cuentas de socios; no cambia el total
  'gasto_bolsillo',      -- un socio pagó con dinero propio
  'reintegro',           -- Meraki le devuelve a un socio un gasto de bolsillo
  'aporte',              -- aporte de capital de un socio
  'prestamo_recibido',   -- préstamo de un socio a Meraki
  'devolucion_prestamo', -- Meraki devuelve un préstamo a un socio
  'cambio_moneda',       -- conversión entre cuentas de distinta moneda (ej. USD→ARS en Fiwind)
  'ajuste_conciliacion', -- diferencia con el saldo bancario real
  'reversion'            -- asiento espejo que anula una operación confirmada
);

create type public.operation_status as enum ('borrador', 'pendiente', 'confirmado', 'anulado');
create type public.ledger_kind as enum ('activo', 'pasivo', 'patrimonio', 'ingreso', 'gasto');
create type public.category_kind as enum ('ingreso', 'gasto');

-- ---------------------------------------------------------------------
-- Socios, usuarios e invitaciones
-- ---------------------------------------------------------------------
create table public.partners (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(trim(name)) > 0),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.members (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  email      text not null,
  partner_id uuid references public.partners (id),
  role       public.member_role not null default 'socio',
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.invitations (
  email       text primary key check (email = lower(trim(email))),
  partner_id  uuid references public.partners (id),
  role        public.member_role not null default 'socio',
  invited_by  uuid references auth.users (id) default auth.uid(),
  created_at  timestamptz not null default now(),
  accepted_at timestamptz
);

-- ---------------------------------------------------------------------
-- Parámetros configurables
-- ---------------------------------------------------------------------
create table public.settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) default auth.uid()
);

-- ---------------------------------------------------------------------
-- Cuentas donde hay dinero de Meraki: cuentas bancarias personales de
-- los socios y billeteras (Wise, Fiwind). Cada cuenta tiene UNA moneda;
-- una app con caja en pesos y en dólares se carga como dos cuentas.
-- partner_id = socio titular/custodio (nulo si no corresponde a un socio).
-- ---------------------------------------------------------------------
create table public.accounts (
  id         uuid primary key default gen_random_uuid(),
  partner_id uuid references public.partners (id),
  name       text not null unique check (length(trim(name)) > 0),
  bank       text,
  currency   char(3) not null default 'ARS' check (currency in ('ARS', 'USD')),
  -- Comisión (%) que cobra la cuenta al extraer o convertir. Nula = no configurada;
  -- sólo sugiere un valor: la comisión real se confirma en cada operación.
  fee_pct    numeric(7,4) check (fee_pct >= 0 and fee_pct < 100),
  active     boolean not null default true,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) > 0),
  kind       public.category_kind not null,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  unique (name, kind)
);

-- ---------------------------------------------------------------------
-- Plan de cuentas del libro mayor
-- role: fondos | reintegros_por_pagar | prestamos_socio | aportes_socio
--       | categoria | apertura | diferencias_conciliacion | cambio_moneda
-- Las cuentas contables (salvo "fondos") pueden tener saldo en varias
-- monedas: la moneda está en cada línea.
-- ---------------------------------------------------------------------
create table public.ledger_accounts (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  kind        public.ledger_kind not null,
  role        text not null check (role in (
                'fondos', 'reintegros_por_pagar', 'prestamos_socio', 'aportes_socio',
                'categoria', 'apertura', 'diferencias_conciliacion', 'cambio_moneda', 'comisiones')),
  account_id  uuid unique references public.accounts (id),
  partner_id  uuid references public.partners (id),
  category_id uuid unique references public.categories (id),
  created_at  timestamptz not null default now(),
  check (role <> 'fondos' or account_id is not null),
  check (role not in ('reintegros_por_pagar', 'prestamos_socio', 'aportes_socio') or partner_id is not null),
  check (role <> 'categoria' or category_id is not null)
);
create unique index ledger_accounts_partner_role_uq
  on public.ledger_accounts (role, partner_id) where partner_id is not null;
create unique index ledger_accounts_singleton_uq
  on public.ledger_accounts (role) where role in ('apertura', 'diferencias_conciliacion', 'cambio_moneda', 'comisiones');

-- ---------------------------------------------------------------------
-- Operaciones (registro central de movimientos)
-- ---------------------------------------------------------------------
create table public.operations (
  id              uuid primary key default gen_random_uuid(),
  number          bigint generated always as identity unique,
  kind            public.operation_kind not null,
  status          public.operation_status not null default 'borrador',
  effective_date  date not null,
  amount          numeric(15,2) not null check (amount > 0),
  currency        char(3) not null default 'ARS' check (currency in ('ARS', 'USD')),
  -- Sólo para cambio de moneda: importe recibido en la cuenta destino.
  amount_to       numeric(15,2) check (amount_to > 0),
  currency_to     char(3) check (currency_to in ('ARS', 'USD')),
  exchange_rate   numeric(18,6) generated always as (round(amount_to / amount, 6)) stored,
  -- Comisión cobrada por la cuenta de origen (transferencias y cambios), en la
  -- moneda de origen. Sale de la cuenta ADEMÁS de "amount":
  --   total que sale del origen = amount + fee_amount
  fee_amount      numeric(15,2) check (fee_amount >= 0),
  description     text not null check (length(trim(description)) > 0),
  from_account_id uuid references public.accounts (id),
  to_account_id   uuid references public.accounts (id),
  partner_id      uuid references public.partners (id),
  category_id     uuid references public.categories (id),
  counterparty    text,
  reverses_id     uuid unique references public.operations (id),
  void_reason     text,
  created_by      uuid not null references auth.users (id),
  created_at      timestamptz not null default now(),
  confirmed_by    uuid references auth.users (id),
  confirmed_at    timestamptz,
  voided_by       uuid references auth.users (id),
  voided_at       timestamptz
);
create index operations_date_idx on public.operations (effective_date desc, number desc);
create index operations_from_idx on public.operations (from_account_id);
create index operations_to_idx on public.operations (to_account_id);
create index operations_partner_idx on public.operations (partner_id);
create index operations_status_idx on public.operations (status);
-- Una sola apertura vigente por cuenta (para rehacerla se anula la anterior).
create unique index operations_one_opening_per_account
  on public.operations (to_account_id)
  where kind = 'apertura' and status <> 'anulado';

-- ---------------------------------------------------------------------
-- Libro mayor
-- ---------------------------------------------------------------------
create table public.journal_entries (
  id           uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique references public.operations (id),
  entry_date   date not null,
  created_at   timestamptz not null default now()
);

create table public.journal_lines (
  id                bigint generated always as identity primary key,
  entry_id          uuid not null references public.journal_entries (id),
  ledger_account_id uuid not null references public.ledger_accounts (id),
  currency          char(3) not null check (currency in ('ARS', 'USD')),
  debit             numeric(15,2) not null default 0 check (debit >= 0),
  credit            numeric(15,2) not null default 0 check (credit >= 0),
  check ((debit > 0 and credit = 0) or (credit > 0 and debit = 0))
);
create index journal_lines_entry_idx on public.journal_lines (entry_id);
create index journal_lines_ledger_idx on public.journal_lines (ledger_account_id);

-- ---------------------------------------------------------------------
-- Conciliaciones, comprobantes y auditoría
-- ---------------------------------------------------------------------
create table public.reconciliations (
  id                       uuid primary key default gen_random_uuid(),
  account_id               uuid not null references public.accounts (id),
  as_of                    date not null,
  bank_balance             numeric(15,2) not null,
  computed_balance         numeric(15,2) not null,
  difference               numeric(15,2) generated always as (bank_balance - computed_balance) stored,
  note                     text,
  adjustment_operation_id  uuid references public.operations (id),
  created_by               uuid not null references auth.users (id),
  created_at               timestamptz not null default now()
);
create index reconciliations_account_idx on public.reconciliations (account_id, as_of desc, created_at desc);

create table public.attachments (
  id           uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations (id),
  storage_path text not null unique,
  file_name    text not null,
  mime_type    text,
  size_bytes   bigint,
  uploaded_by  uuid not null references auth.users (id) default auth.uid(),
  created_at   timestamptz not null default now()
);
create index attachments_operation_idx on public.attachments (operation_id);

create table public.audit_log (
  id         bigint generated always as identity primary key,
  table_name text not null,
  record_id  text,
  action     text not null,
  old_data   jsonb,
  new_data   jsonb,
  actor      uuid,
  at         timestamptz not null default now()
);
create index audit_log_record_idx on public.audit_log (table_name, record_id);
create index audit_log_at_idx on public.audit_log (at desc);

-- =====================================================================
-- Funciones de permisos
-- =====================================================================
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and active);
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and active and role = 'admin');
$$;

-- Permisos configurables para socios (los administradores siempre pueden).
create or replace function public.can(perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (
    public.is_member() and coalesce(
      (select (value ->> perm)::boolean from public.settings where key = 'permisos'), false)
  );
$$;

create or replace function public.require(perm text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if perm = 'member' then
    if not public.is_member() then raise exception 'Acceso denegado: no sos miembro de Meraki' using errcode = '42501'; end if;
  elsif perm = 'admin' then
    if not public.is_admin() then raise exception 'Acceso denegado: requiere administrador' using errcode = '42501'; end if;
  elsif not public.can(perm) then
    raise exception 'Acceso denegado: falta el permiso "%"', perm using errcode = '42501';
  end if;
end;
$$;

-- =====================================================================
-- Alta de usuarios: sólo invitados (el primer usuario es administrador)
-- =====================================================================
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  inv public.invitations;
begin
  if not exists (select 1 from public.members) then
    insert into public.members (user_id, email, role) values (new.id, lower(new.email), 'admin');
    return new;
  end if;

  select * into inv from public.invitations where email = lower(new.email);
  if not found then
    raise exception 'El correo % no está invitado a Meraki Finanzas', new.email using errcode = '42501';
  end if;

  insert into public.members (user_id, email, partner_id, role)
  values (new.id, lower(new.email), inv.partner_id, inv.role);
  update public.invitations set accepted_at = now() where email = inv.email;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- =====================================================================
-- Plan de cuentas automático
-- =====================================================================
create or replace function public.ensure_ledger_for_account() returns trigger
language plpgsql security definer set search_path = public as $$
declare p_name text;
begin
  select name into p_name from public.partners where id = new.partner_id;
  -- El custodio se obtiene de accounts.partner_id (no se duplica acá).
  insert into public.ledger_accounts (name, kind, role, account_id)
  values ('Fondos de Meraki en ' || new.name || coalesce(' (' || p_name || ')', '') || ' ' || new.currency,
          'activo', 'fondos', new.id)
  on conflict (account_id) do update set name = excluded.name;
  return new;
end;
$$;
create trigger accounts_ledger after insert or update of name, partner_id on public.accounts
  for each row execute function public.ensure_ledger_for_account();

create or replace function public.ensure_ledger_for_partner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.ledger_accounts (name, kind, role, partner_id) values
    ('Reintegros por pagar a ' || new.name, 'pasivo', 'reintegros_por_pagar', new.id),
    ('Préstamos de ' || new.name, 'pasivo', 'prestamos_socio', new.id),
    ('Aportes de ' || new.name, 'patrimonio', 'aportes_socio', new.id)
  on conflict (role, partner_id) where partner_id is not null do update set name = excluded.name;
  return new;
end;
$$;
create trigger partners_ledger after insert or update of name on public.partners
  for each row execute function public.ensure_ledger_for_partner();

create or replace function public.ensure_ledger_for_category() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.ledger_accounts (name, kind, role, category_id)
  values (case when new.kind = 'gasto' then 'Gastos: ' else 'Ingresos: ' end || new.name,
          case when new.kind = 'gasto' then 'gasto'::public.ledger_kind else 'ingreso'::public.ledger_kind end,
          'categoria', new.id)
  on conflict (category_id) do update set name = excluded.name;
  return new;
end;
$$;
create trigger categories_ledger after insert or update of name on public.categories
  for each row execute function public.ensure_ledger_for_category();

create or replace function public.ledger_id(p_role text, p_account uuid default null,
                                            p_partner uuid default null, p_category uuid default null)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  select id into v from public.ledger_accounts
   where role = p_role
     and (p_account is null or account_id = p_account)
     and (p_partner is null or partner_id = p_partner)
     and (p_category is null or category_id = p_category)
   limit 1;
  if v is null then
    raise exception 'No existe la cuenta contable % para el dato indicado', p_role;
  end if;
  return v;
end;
$$;

-- =====================================================================
-- Validación de la forma de cada operación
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

  if coalesce(new.fee_amount, 0) > 0 and new.kind not in ('transferencia', 'cambio_moneda', 'reversion') then
    raise exception 'Sólo transferencias y cambios de moneda llevan comisión';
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
    when 'reversion' then
      if new.reverses_id is null then
        raise exception 'Una reversión debe indicar la operación que revierte'; end if;
  end case;

  if new.kind not in ('reversion') and new.reverses_id is not null then
    raise exception 'Sólo una reversión puede referenciar otra operación';
  end if;

  if new.kind not in ('apertura', 'reversion', 'ajuste_conciliacion') then
    select (value #>> '{}')::date into start_date from public.settings where key = 'fecha_inicio';
    if start_date is not null and new.effective_date < start_date then
      raise exception 'La fecha % es anterior al inicio del registro (%). Usá la apertura para saldos previos.',
        new.effective_date, start_date;
    end if;
  end if;

  return new;
end;
$$;
create trigger operations_validate before insert or update on public.operations
  for each row execute function public.validate_operation();

-- Lo confirmado es inmutable: sólo puede pasar a "anulado" (con su reversión).
create or replace function public.protect_operation() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Las operaciones no se borran: se anulan o se revierten';
  end if;

  if old.status = 'anulado' then
    raise exception 'La operación #% está anulada y no se puede modificar', old.number;
  end if;

  if old.status = 'confirmado' then
    if new.status <> 'anulado'
       or (to_jsonb(new) - array['status','voided_by','voided_at','void_reason','exchange_rate'])
          <> (to_jsonb(old) - array['status','voided_by','voided_at','void_reason','exchange_rate']) then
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
create trigger operations_protect before update or delete on public.operations
  for each row execute function public.protect_operation();

-- El libro mayor es de sólo agregado.
create or replace function public.protect_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'La tabla % es de sólo agregado', tg_table_name;
end;
$$;
create trigger journal_entries_append_only before update or delete on public.journal_entries
  for each row execute function public.protect_append_only();
create trigger journal_lines_append_only before update or delete on public.journal_lines
  for each row execute function public.protect_append_only();
create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function public.protect_append_only();
create trigger reconciliations_append_only before update or delete on public.reconciliations
  for each row execute function public.protect_append_only();

-- Cada asiento debe quedar equilibrado al terminar la transacción.
create or replace function public.check_entry_balanced() returns trigger
language plpgsql set search_path = public as $$
declare n int; bad text;
begin
  select count(*) into n from public.journal_lines where entry_id = new.entry_id;
  select string_agg(currency || ': debe ' || d || ' / haber ' || c, '; ') into bad
    from (select currency, sum(debit) d, sum(credit) c from public.journal_lines
           where entry_id = new.entry_id group by currency) t
   where d <> c;
  if n < 2 or bad is not null then
    raise exception 'Asiento desequilibrado (%; % líneas)', coalesce(bad, 'sin diferencias'), n;
  end if;
  if exists (select 1 from public.journal_lines l join public.ledger_accounts la on la.id = l.ledger_account_id
              join public.accounts a on a.id = la.account_id
             where l.entry_id = new.entry_id and l.currency <> a.currency) then
    raise exception 'Una línea tiene una moneda distinta a la de su cuenta';
  end if;
  return null;
end;
$$;
create constraint trigger journal_lines_balanced
  after insert on public.journal_lines
  deferrable initially deferred
  for each row execute function public.check_entry_balanced();

-- =====================================================================
-- Auditoría genérica
-- =====================================================================
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rec jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  rid text := coalesce(rec ->> 'id', rec ->> 'user_id', rec ->> 'email', rec ->> 'key');
begin
  insert into public.audit_log (table_name, record_id, action, old_data, new_data, actor)
  values (tg_table_name, rid, lower(tg_op),
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end,
          auth.uid());
  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['partners','members','invitations','settings','accounts','categories',
                           'operations','reconciliations','attachments'] loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function public.audit_row()', t || '_audit', t);
  end loop;
end;
$$;

-- =====================================================================
-- Motor de asientos
-- =====================================================================
-- La comisión es un gasto aparte que sale de la cuenta de origen.
create or replace function public.post_fee(p_entry uuid, op public.operations) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(op.fee_amount, 0) > 0 then
    insert into public.journal_lines (entry_id, ledger_account_id, currency, debit, credit) values
      (p_entry, public.ledger_id('comisiones'), op.currency, op.fee_amount, 0),
      (p_entry, public.ledger_id('fondos', p_account => op.from_account_id), op.currency, 0, op.fee_amount);
  end if;
end;
$$;

create or replace function public.post_operation(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  op public.operations;
  entry uuid;
  dr uuid; cr uuid;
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
    -- Sale moneda de origen, entra moneda de destino; la cuenta puente
    -- equilibra cada moneda por separado. No hay ingreso ni gasto.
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
  end case;

  insert into public.journal_lines (entry_id, ledger_account_id, currency, debit, credit)
  values (entry, dr, op.currency, op.amount, 0), (entry, cr, op.currency, 0, op.amount);
  perform public.post_fee(entry, op);
  return entry;
end;
$$;

-- =====================================================================
-- API (RPC) para la aplicación
-- =====================================================================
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
  p_fee_amount      numeric default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.require('member');
  if p_kind = 'reversion' then
    raise exception 'Las reversiones se crean anulando una operación';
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
    from_account_id, to_account_id, partner_id, category_id, counterparty, created_by)
  values (p_kind, case when p_status = 'confirmado' then 'borrador' else p_status end,
    p_effective_date, p_amount, coalesce(p_currency, 'ARS'), p_amount_to, nullif(p_fee_amount, 0), trim(p_description),
    p_from_account_id, p_to_account_id, p_partner_id, p_category_id,
    nullif(trim(p_counterparty), ''), auth.uid())
  returning id into v_id;

  if p_status = 'confirmado' then
    perform public.confirm_operation(v_id);
  end if;
  return v_id;
end;
$$;

create or replace function public.confirm_operation(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare op public.operations;
begin
  perform public.require('member');
  select * into op from public.operations where id = p_id for update;
  if not found then raise exception 'Operación inexistente'; end if;
  if op.status not in ('borrador', 'pendiente') then
    raise exception 'La operación #% ya está %', op.number, op.status;
  end if;
  if op.kind = 'apertura' then perform public.require('registrar_apertura'); end if;

  perform public.post_operation(p_id);
  update public.operations
     set status = 'confirmado', confirmed_by = auth.uid(), confirmed_at = now()
   where id = p_id;
end;
$$;

-- Anula una operación. Si estaba confirmada, genera la reversión espejo.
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
      from_account_id, to_account_id, partner_id, category_id, counterparty,
      reverses_id, void_reason, created_by, confirmed_by, confirmed_at)
  values ('reversion', 'confirmado', coalesce(p_date, current_date), op.amount, op.currency, op.amount_to, op.currency_to, op.fee_amount,
      'Reversión de #' || op.number || ': ' || op.description,
      op.to_account_id, op.from_account_id, op.partner_id, op.category_id, op.counterparty,
      op.id, trim(p_reason), auth.uid(), auth.uid(), now())
  returning id into rev;

  perform public.post_operation(rev);

  update public.operations
     set status = 'anulado', voided_by = auth.uid(), voided_at = now(), void_reason = trim(p_reason)
   where id = p_id;
  return rev;
end;
$$;

-- Saldo de fondos de Meraki en una cuenta, calculado del libro mayor.
create or replace function public.account_balance(p_account_id uuid, p_as_of date default null)
returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(l.debit - l.credit), 0)::numeric(15,2)
    from public.journal_lines l
    join public.journal_entries e on e.id = l.entry_id
    join public.ledger_accounts la on la.id = l.ledger_account_id
   where la.role = 'fondos' and la.account_id = p_account_id
     and (p_as_of is null or e.entry_date <= p_as_of);
$$;

-- Registra una conciliación y, opcionalmente, el ajuste por la diferencia.
create or replace function public.record_reconciliation(
  p_account_id uuid, p_as_of date, p_bank_balance numeric,
  p_note text default null, p_create_adjustment boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  computed numeric(15,2);
  diff numeric(15,2);
  adj uuid;
  rec uuid;
begin
  perform public.require('member');
  if p_bank_balance is null or round(p_bank_balance, 2) <> p_bank_balance then
    raise exception 'Saldo bancario inválido';
  end if;
  computed := public.account_balance(p_account_id, p_as_of);
  diff := p_bank_balance - computed;

  if p_create_adjustment and diff <> 0 then
    perform public.require('ajustar_conciliacion');
    if length(coalesce(trim(p_note), '')) < 3 then
      raise exception 'Explicá el motivo del ajuste en la nota';
    end if;
    insert into public.operations (kind, status, effective_date, amount, description,
        from_account_id, to_account_id, created_by)
    values ('ajuste_conciliacion', 'borrador', p_as_of, abs(diff),
        'Ajuste de conciliación: ' || trim(p_note),
        case when diff < 0 then p_account_id end,
        case when diff > 0 then p_account_id end,
        auth.uid())
    returning id into adj;
    perform public.confirm_operation(adj);
  end if;

  insert into public.reconciliations (account_id, as_of, bank_balance, computed_balance, note,
                                      adjustment_operation_id, created_by)
  values (p_account_id, p_as_of, p_bank_balance, computed, nullif(trim(p_note), ''), adj, auth.uid())
  returning id into rec;
  return rec;
end;
$$;

-- =====================================================================
-- Vistas (respetan RLS de quien consulta)
-- =====================================================================
create view public.v_account_balances with (security_invoker = true) as
select a.id as account_id, a.name as account_name, a.bank, a.currency, a.active,
       p.id as partner_id, p.name as partner_name,
       coalesce(sum(l.debit - l.credit), 0)::numeric(15,2) as balance,
       r.as_of as last_reconciled_on, r.bank_balance as last_bank_balance,
       -- diferencia vigente: saldo bancario informado vs. saldo calculado hoy a esa fecha
       (r.bank_balance - public.account_balance(a.id, r.as_of))::numeric(15,2) as last_difference
  from public.accounts a
  left join public.partners p on p.id = a.partner_id
  left join public.ledger_accounts la on la.account_id = a.id and la.role = 'fondos'
  left join public.journal_lines l on l.ledger_account_id = la.id
  left join lateral (
    select rr.as_of, rr.bank_balance
      from public.reconciliations rr
     where rr.account_id = a.id
     order by rr.as_of desc, rr.created_at desc
     limit 1) r on true
 group by a.id, p.id, r.as_of, r.bank_balance;

-- Saldo de cada cuenta contable, por moneda.
create view public.v_ledger_balances with (security_invoker = true) as
select la.id as ledger_account_id, la.name, la.kind, la.role, la.account_id, la.partner_id, la.category_id,
       l.currency,
       sum(l.debit)::numeric(15,2) as debit,
       sum(l.credit)::numeric(15,2) as credit,
       (case when la.kind in ('activo','gasto')
             then sum(l.debit - l.credit)
             else sum(l.credit - l.debit) end)::numeric(15,2) as balance
  from public.ledger_accounts la
  join public.journal_lines l on l.ledger_account_id = la.id
 group by la.id, l.currency;

-- Posición de cada socio por moneda: fondos que custodia y lo que Meraki le debe.
create view public.v_partner_positions with (security_invoker = true) as
select p.id as partner_id, p.name, p.active, c.currency,
  coalesce((select sum(b.balance) from public.v_account_balances b where b.partner_id = p.id and b.currency = c.currency), 0)::numeric(15,2) as custody_balance,
  coalesce((select balance from public.v_ledger_balances v where v.partner_id = p.id and v.currency = c.currency and v.role = 'reintegros_por_pagar'), 0)::numeric(15,2) as reimbursements_due,
  coalesce((select balance from public.v_ledger_balances v where v.partner_id = p.id and v.currency = c.currency and v.role = 'prestamos_socio'), 0)::numeric(15,2) as loans_due,
  coalesce((select balance from public.v_ledger_balances v where v.partner_id = p.id and v.currency = c.currency and v.role = 'aportes_socio'), 0)::numeric(15,2) as contributions
from public.partners p
cross join (values ('ARS'::char(3)), ('USD'::char(3))) as c(currency);

-- Último tipo de cambio efectivamente usado en un cambio USD→ARS confirmado.
create view public.v_last_exchange_rate with (security_invoker = true) as
select o.id as operation_id, o.number, o.effective_date, o.amount as usd, o.amount_to as ars, o.exchange_rate
  from public.operations o
 where o.kind = 'cambio_moneda' and o.status = 'confirmado'
   and o.currency = 'USD' and o.currency_to = 'ARS'
 order by o.effective_date desc, o.number desc
 limit 1;

-- Extracto por cuenta con saldo acumulado.
create view public.v_account_statement with (security_invoker = true) as
select la.account_id, l.currency, o.id as operation_id, o.number, o.kind, o.status, e.entry_date,
       o.description, o.counterparty, l.debit as inflow, l.credit as outflow,
       sum(l.debit - l.credit) over (partition by la.account_id
                                     order by e.entry_date, o.number, l.id)::numeric(15,2) as running_balance
  from public.journal_lines l
  join public.journal_entries e on e.id = l.entry_id
  join public.operations o on o.id = e.operation_id
  join public.ledger_accounts la on la.id = l.ledger_account_id
 where la.role = 'fondos';

-- =====================================================================
-- Seguridad: RLS
-- =====================================================================
alter table public.partners        enable row level security;
alter table public.members         enable row level security;
alter table public.invitations     enable row level security;
alter table public.settings        enable row level security;
alter table public.accounts        enable row level security;
alter table public.categories      enable row level security;
alter table public.ledger_accounts enable row level security;
alter table public.operations      enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_lines   enable row level security;
alter table public.reconciliations enable row level security;
alter table public.attachments     enable row level security;
alter table public.audit_log       enable row level security;

-- Lectura para miembros activos
create policy members_read on public.partners        for select to authenticated using (public.is_member());
create policy members_read on public.members         for select to authenticated using (public.is_member());
create policy members_read on public.settings        for select to authenticated using (public.is_member());
create policy members_read on public.accounts        for select to authenticated using (public.is_member());
create policy members_read on public.categories      for select to authenticated using (public.is_member());
create policy members_read on public.ledger_accounts for select to authenticated using (public.is_member());
create policy members_read on public.operations      for select to authenticated using (public.is_member());
create policy members_read on public.journal_entries for select to authenticated using (public.is_member());
create policy members_read on public.journal_lines   for select to authenticated using (public.is_member());
create policy members_read on public.reconciliations for select to authenticated using (public.is_member());
create policy members_read on public.attachments     for select to authenticated using (public.is_member());
create policy audit_read   on public.audit_log       for select to authenticated using (public.can('ver_auditoria'));
create policy admin_read   on public.invitations     for select to authenticated using (public.is_admin());

-- Escritura directa sólo para administración (datos maestros)
create policy admin_write on public.partners    for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_write on public.accounts    for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_write on public.categories  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_write on public.invitations for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_write on public.settings    for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_update on public.members    for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Comprobantes: cualquier miembro adjunta; sólo administración quita.
create policy members_attach on public.attachments for insert to authenticated
  with check (public.is_member() and uploaded_by = auth.uid());
create policy admin_delete on public.attachments for delete to authenticated using (public.is_admin());

-- operations, journal_*, reconciliations, audit_log: sin políticas de escritura.
-- Sólo se escriben mediante las funciones de arriba (security definer).

-- Las filas de datos maestros no se borran si ya tienen historial.
revoke delete on public.partners, public.accounts, public.categories from authenticated;

-- =====================================================================
-- Permisos de ejecución
-- =====================================================================
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.is_member(), public.is_admin(), public.can(text),
  public.create_operation(public.operation_kind, date, numeric, text, uuid, uuid, uuid, uuid, text, public.operation_status, char, numeric, numeric),
  public.confirm_operation(uuid), public.void_operation(uuid, text, date),
  public.account_balance(uuid, date),
  public.record_reconciliation(uuid, date, numeric, text, boolean)
to authenticated;
revoke execute on function public.post_operation(uuid), public.post_fee(uuid, public.operations), public.require(text),
  public.ledger_id(text, uuid, uuid, uuid), public.handle_new_user() from authenticated;

-- =====================================================================
-- Datos iniciales
-- =====================================================================
insert into public.partners (name) values ('Maru'), ('Joni'), ('Maikhol');

insert into public.ledger_accounts (name, kind, role) values
  ('Saldos de apertura', 'patrimonio', 'apertura'),
  ('Diferencias de conciliación', 'gasto', 'diferencias_conciliacion'),
  ('Cambio de moneda', 'patrimonio', 'cambio_moneda'),
  ('Comisiones financieras (Wise, Fiwind, bancos)', 'gasto', 'comisiones');

insert into public.categories (name, kind) values
  ('Servicios audiovisuales', 'ingreso'),
  ('Otros ingresos', 'ingreso'),
  ('Costos de producción', 'gasto'),
  ('Gastos operativos', 'gasto'),
  ('Obligaciones fiscales', 'gasto'),
  ('Sueldos', 'gasto'),
  ('Adicionales', 'gasto'),
  ('Equipamiento', 'gasto'),
  ('Cuotas', 'gasto'),
  ('Otros', 'gasto');

-- Sueldos y adicional de Maru quedan SIN valor hasta que los socios los configuren.
insert into public.settings (key, value) values
  ('fecha_inicio', to_jsonb('2027-01-01'::text)),
  ('permisos', jsonb_build_object(
      'registrar_apertura',   false,
      'anular_confirmados',   false,
      'ajustar_conciliacion', false,
      'ver_auditoria',        true)),
  ('remuneraciones', jsonb_build_object(
      'sueldo_mensual', jsonb_build_object('Maru', null, 'Joni', null, 'Maikhol', null),
      'adicional_rodaje_maru', null));
