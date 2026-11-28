-- Escenarios de aceptación de la Etapa 1 (sección 15 del documento maestro).
-- Se ejecuta sobre una base con 00_auth_stub.sql + migraciones. Falla ante el primer assert.
\set ON_ERROR_STOP 1
reset role;
create schema t;
grant usage on schema t to authenticated;
create or replace function t.as_user(p_email text) returns void language plpgsql security definer as $$
begin
  perform set_config('request.jwt.claim.sub', (select id::text from auth.users where email = p_email), false);
end $$;
create or replace function t.bal(p_name text) returns numeric language sql as $$
  select public.account_balance((select id from public.accounts where name = p_name)) $$;
create or replace function t.total() returns numeric language sql as $$
  select coalesce(sum(public.account_balance(id)),0) from public.accounts where currency = 'ARS' $$;
create or replace function t.acc(p_name text) returns uuid language sql as $$
  select id from public.accounts where name = p_name $$;
create or replace function t.partner(p_name text) returns uuid language sql as $$
  select id from public.partners where name = p_name $$;
create or replace function t.cat(p_name text) returns uuid language sql as $$
  select id from public.categories where name = p_name $$;

-- Usuarios: el primero es admin; los demás deben estar invitados.
insert into auth.users (email) values ('maru@meraki.test');
insert into public.invitations (email, partner_id, role) values
  ('joni@meraki.test', t.partner('Joni'), 'socio'),
  ('maikhol@meraki.test', t.partner('Maikhol'), 'socio');
insert into auth.users (email) values ('joni@meraki.test'), ('maikhol@meraki.test');
update public.members set partner_id = t.partner('Maru') where email = 'maru@meraki.test';
do $$ begin
  begin insert into auth.users (email) values ('intruso@x.test'); raise exception 'FALLO: entró un no invitado';
  exception when insufficient_privilege then null; end;
  assert (select role from public.members where email='maru@meraki.test') = 'admin';
  assert (select role from public.members where email='joni@meraki.test') = 'socio';
end $$;

set role authenticated;
select t.as_user('maru@meraki.test');
insert into public.accounts (partner_id, name, bank) values
  (t.partner('Maru'), 'Maru Galicia', 'Galicia'),
  (t.partner('Joni'), 'Joni Santander', 'Santander'),
  (t.partner('Maikhol'), 'Maikhol MP', 'Mercado Pago');

-- Apertura: saldos de cierre de diciembre 2026
select public.create_operation('apertura', '2026-12-31', 800000, 'Saldo inicial', null, t.acc('Maru Galicia'));
select public.create_operation('apertura', '2026-12-31', 450000, 'Saldo inicial', null, t.acc('Joni Santander'));
select public.create_operation('apertura', '2026-12-31', 250000, 'Saldo inicial', null, t.acc('Maikhol MP'));
do $$ begin assert t.total() = 1500000, 'total apertura'; end $$;

-- Una socia no puede cargar aperturas ni fechas previas al inicio
select t.as_user('joni@meraki.test');
do $$ begin
  begin perform public.create_operation('apertura', '2026-12-31', 1, 'x', null, t.acc('Joni Santander'));
        raise exception 'FALLO: socio cargó apertura';
  exception when insufficient_privilege then null; end;
  begin perform public.create_operation('ingreso', '2026-12-15', 1, 'x', null, t.acc('Joni Santander'), null, t.cat('Otros ingresos'));
        raise exception 'FALLO: fecha previa al inicio';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
  end;
end $$;

-- 1. Maru factura y recibe un anticipo
select t.as_user('maru@meraki.test');
select public.create_operation('ingreso', '2027-01-05', 300000, 'Anticipo 50% proyecto X', null, t.acc('Maru Galicia'),
                               null, t.cat('Servicios audiovisuales'), 'Cliente X');
do $$ begin assert t.bal('Maru Galicia') = 1100000; assert t.total() = 1800000; end $$;

-- 3 / 16. Joni transfiere a Maikhol: el total no cambia
select t.as_user('joni@meraki.test');
select public.create_operation('transferencia', '2027-01-06', 100000, 'Para pagar alquiler de equipo',
                               t.acc('Joni Santander'), t.acc('Maikhol MP'));
do $$ begin
  assert t.bal('Joni Santander') = 350000;
  assert t.bal('Maikhol MP') = 350000;
  assert t.total() = 1800000, 'la transferencia cambió el total';
end $$;

-- 4. Maru paga un proveedor desde su cuenta
select t.as_user('maru@meraki.test');
select public.create_operation('egreso', '2027-01-07', 50000, 'Alquiler de luces', t.acc('Maru Galicia'), null,
                               null, t.cat('Costos de producción'), 'Rental SA');
do $$ begin assert t.bal('Maru Galicia') = 1050000; end $$;

-- 5. Maikhol paga un gasto con dinero propio: no cambia su custodia, genera reintegro
select t.as_user('maikhol@meraki.test');
select public.create_operation('gasto_bolsillo', '2027-01-08', 20000, 'Nafta rodaje', null, null,
                               t.partner('Maikhol'), t.cat('Costos de producción'));
do $$ begin
  assert t.bal('Maikhol MP') = 350000;
  assert (select reimbursements_due from public.v_partner_positions where name='Maikhol' and currency='ARS') = 20000;
end $$;
select public.create_operation('reintegro', '2027-01-09', 20000, 'Reintegro nafta', t.acc('Maru Galicia'), null,
                               t.partner('Maikhol'));
do $$ begin
  assert (select reimbursements_due from public.v_partner_positions where name='Maikhol' and currency='ARS') = 0;
  assert t.bal('Maru Galicia') = 1030000;
end $$;

-- Borradores / pendientes no afectan saldos hasta confirmarse
select public.create_operation('ingreso', '2027-01-10', 999, 'Pendiente', null, t.acc('Maikhol MP'),
                               null, t.cat('Otros ingresos'), null, 'pendiente');
do $$ begin assert t.bal('Maikhol MP') = 350000; end $$;
select public.confirm_operation((select id from public.operations where description='Pendiente'));
do $$ begin assert t.bal('Maikhol MP') = 350999; end $$;
-- 17. Confirmar dos veces no duplica
do $$ begin
  begin perform public.confirm_operation((select id from public.operations where description='Pendiente'));
        raise exception 'FALLO: doble confirmación';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  assert t.bal('Maikhol MP') = 350999;
end $$;

-- Escritura directa prohibida; lo confirmado no se edita ni se borra
do $$ begin
  begin insert into public.operations (kind, effective_date, amount, description, to_account_id, created_by)
        values ('apertura', '2027-01-01', 1, 'hack', t.acc('Maikhol MP'), auth.uid());
        raise exception 'FALLO: insert directo';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  begin update public.operations set amount = 1 where description = 'Alquiler de luces'; raise exception 'FALLO: edición';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin delete from public.operations where description = 'Alquiler de luces'; raise exception 'FALLO: borrado';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin delete from public.journal_lines; raise exception 'FALLO: borrado mayor';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
set role authenticated;

-- 14. Diferencia con el banco: Joni informa 349.000 y el sistema calcula 350.000
select t.as_user('joni@meraki.test');
select public.record_reconciliation(t.acc('Joni Santander'), '2027-01-31', 349000, 'Control mensual');
do $$ begin
  assert (select last_difference from public.v_account_balances where account_name='Joni Santander') = -1000;
  assert t.bal('Joni Santander') = 350000; -- sin ajuste no cambia nada
  begin perform public.record_reconciliation(t.acc('Joni Santander'), '2027-01-31', 349000, 'Comisión', true);
        raise exception 'FALLO: socio ajustó';
  exception when insufficient_privilege then null; end;
end $$;
select t.as_user('maru@meraki.test');
select public.record_reconciliation(t.acc('Joni Santander'), '2027-01-31', 349000, 'Comisión bancaria', true);
do $$ begin
  assert t.bal('Joni Santander') = 349000;
  assert (select last_difference from public.v_account_balances where account_name='Joni Santander') = 0;
end $$;

-- 15. Anulación por reversión sin borrar historial
select t.as_user('joni@meraki.test');
do $$ begin
  begin perform public.void_operation((select id from public.operations where description='Alquiler de luces'), 'error');
        raise exception 'FALLO: socio anuló';
  exception when insufficient_privilege then null; end;
end $$;
select t.as_user('maru@meraki.test');
select public.void_operation((select id from public.operations where description='Alquiler de luces'), 'Se cargó dos veces', '2027-01-10');
do $$ begin
  assert t.bal('Maru Galicia') = 1080000;
  assert (select status from public.operations where description='Alquiler de luces') = 'anulado';
  assert (select count(*) from public.operations where kind='reversion') = 1;
end $$;


-- Dólares: cobro en Wise, paso a Fiwind con comisión y cambio parcial a pesos
select t.as_user('maru@meraki.test');
insert into public.accounts (partner_id, name, bank, currency, fee_pct) values
  (null, 'Wise USD', 'Wise', 'USD', null),
  (t.partner('Maru'), 'Fiwind USD', 'Fiwind', 'USD', 1),
  (t.partner('Maru'), 'Fiwind ARS', 'Fiwind', 'ARS', null);
select public.create_operation('ingreso', '2027-01-12', 1000, 'Cobro cliente exterior', null, t.acc('Wise USD'),
                               null, t.cat('Servicios audiovisuales'), 'Client Inc');
do $$ begin
  assert (select currency from public.operations where description = 'Cobro cliente exterior') = 'USD';
  assert t.bal('Wise USD') = 1000;
  assert (select balance from public.v_account_balances where account_name = 'Wise USD') = 1000; -- cuenta sin socio
  -- no se puede mezclar monedas en una transferencia
  begin perform public.create_operation('transferencia', '2027-01-13', 10, 'mal', t.acc('Wise USD'), t.acc('Fiwind ARS'));
        raise exception 'FALLO: transferencia entre monedas';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
-- Wise -> Fiwind: llegan 990, comisión 10
select public.create_operation('transferencia', '2027-01-13', 990, 'Paso a Fiwind', t.acc('Wise USD'), t.acc('Fiwind USD'),
                               null, null, null, 'confirmado', 'USD', null, 10);
do $$ begin
  assert t.bal('Wise USD') = 0;
  assert t.bal('Fiwind USD') = 990;
  assert (select balance from public.v_ledger_balances where role = 'comisiones' and currency = 'USD') = 10;
end $$;
-- Fin de mes: faltan pesos. Se convierten 500 USD a 1.200 = 600.000 ARS, comisión 5 USD
select public.create_operation('cambio_moneda', '2027-01-30', 500, 'Cambio para sueldos', t.acc('Fiwind USD'), t.acc('Fiwind ARS'),
                               null, null, null, 'confirmado', 'USD', 600000, 5);
do $$ begin
  assert t.bal('Fiwind USD') = 485;
  assert t.bal('Fiwind ARS') = 600000;
  assert (select exchange_rate from public.v_last_exchange_rate) = 1200;
  assert (select balance from public.v_ledger_balances where role = 'comisiones' and currency = 'USD') = 15;
  -- el cambio no es ingreso
  assert (select coalesce(sum(balance),0) from public.v_ledger_balances where kind = 'ingreso' and currency = 'ARS') = 300999;
end $$;
select public.void_operation((select id from public.operations where description='Cambio para sueldos'), 'TC mal cargado');
do $$ begin
  assert t.bal('Fiwind USD') = 990;
  assert t.bal('Fiwind ARS') = 0;
  assert (select count(*) from public.v_last_exchange_rate) = 0;
end $$;

-- Libro mayor equilibrado en total y por asiento; auditoría presente
do $$ begin
  assert not exists (select currency from public.journal_lines group by currency having sum(debit) <> sum(credit));
  assert not exists (select entry_id from public.journal_lines group by entry_id, currency having sum(debit) <> sum(credit));
  assert (select count(*) from public.audit_log where table_name='operations') > 10;
  assert (select count(*) from public.v_account_statement where account_id = t.acc('Maru Galicia')) = 5;
end $$;

-- Un no-miembro no ve nada
reset role;
insert into public.invitations (email) values ('ex@meraki.test');
insert into auth.users (email) values ('ex@meraki.test');
update public.members set active = false where email = 'ex@meraki.test';
set role authenticated;
select t.as_user('ex@meraki.test');
do $$ begin
  assert (select count(*) from public.operations) = 0;
  assert (select count(*) from public.v_account_balances) = 0;
end $$;
reset role;
select 'OK: todos los escenarios pasaron' as resultado;
