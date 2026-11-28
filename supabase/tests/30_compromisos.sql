-- Escenarios de aceptación de la Etapa 3: sueldos, adicional por rodaje,
-- gastos recurrentes, equipamiento en cuotas y vencimientos de proveedores.
-- Corre a continuación de 10 y 20 (usa sus usuarios, cuentas y helpers).
\set ON_ERROR_STOP 1
reset role;
create or replace function t.ob(p_id uuid) returns public.v_obligations language sql as $$
  select * from public.v_obligations where id = p_id $$;
create or replace function t.pending(p_id uuid) returns numeric language sql as $$
  select pending from public.v_obligations where id = p_id $$;
create or replace function t.ledger(p_role text, p_partner text, p_cur text default 'ARS') returns numeric language sql as $$
  select coalesce((select balance from public.v_ledger_balances where role = p_role and currency = p_cur
                    and partner_id = t.partner(p_partner)), 0) $$;
create or replace function t.salary(p_partner text, p_period date) returns uuid language sql as $$
  select id from public.obligations where kind = 'sueldo' and partner_id = t.partner(p_partner)
     and period = p_period and voided_at is null $$;

set role authenticated;

-- Sin importes asumidos: el adicional no está configurado y no hay sueldos.
select t.as_user('maru@meraki.test');
do $$ begin
  assert (select value ->> 'importe' from public.settings where key = 'adicional_rodaje') is null;
  assert (select value ->> 'criterio' from public.settings where key = 'adicional_rodaje') is null;
  assert (select count(*) from public.obligations) = 0;
  begin perform public.register_shoot(t.prj('Video institucional'), '2027-01-10');
        raise exception 'FALLO: rodaje sin importe configurado';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- 6. Sueldos distintos para los tres socios (los fija el admin)
select t.save('caja_s0', t.total());
select public.set_salary(t.partner('Maru'),    '2027-01-01', 900000);
select public.set_salary(t.partner('Joni'),    '2027-01-15', 750000);  -- se normaliza al mes
select public.set_salary(t.partner('Maikhol'), '2027-01-01', 600000);
do $$ begin
  assert t.total() = t.get('caja_s0'), 'generar sueldos cambió la caja';
  assert t.ledger('sueldos_por_pagar', 'Maru') = 900000;
  assert t.ledger('sueldos_por_pagar', 'Joni') = 750000;
  assert (select count(*) from public.obligations where kind = 'sueldo' and period = '2027-01-01') = 3;
  assert (select salaries_due from public.v_partner_dues where name = 'Maikhol' and currency = 'ARS') = 600000;
end $$;

-- Un socio no fija sueldos
select t.as_user('joni@meraki.test');
do $$ begin
  begin perform public.set_salary(t.partner('Joni'), '2027-02-01', 9999999);
        raise exception 'FALLO: un socio se fijó el sueldo';
  exception when insufficient_privilege then null; end;
  begin perform public.create_operation('pago_remuneracion', '2027-01-30', 1, 'x', t.acc('Joni Santander'), null, t.partner('Joni'));
        raise exception 'FALLO: pago de sueldo por fuera del módulo';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- 7. Un sueldo queda parcialmente pendiente. Joni se paga desde su cuenta.
select t.save('joni0', t.bal('Joni Santander'));
select public.pay_obligation(t.salary('Joni', '2027-01-01'), 500000, '2027-01-31', t.acc('Joni Santander'));
do $$ begin
  assert t.bal('Joni Santander') = t.get('joni0') - 500000;
  assert t.pending(t.salary('Joni', '2027-01-01')) = 250000;
  assert (t.ob(t.salary('Joni', '2027-01-01'))).state in ('parcial', 'vencido');
  assert t.ledger('sueldos_por_pagar', 'Joni') = 250000;
  -- no se paga de más
  begin perform public.pay_obligation(t.salary('Joni', '2027-01-01'), 250000.01, '2027-01-31', t.acc('Joni Santander'));
        raise exception 'FALLO: pago mayor al pendiente';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  -- Joni no puede pagar desde la cuenta de Maikhol
  begin perform public.pay_obligation(t.salary('Maikhol', '2027-01-01'), 1, '2027-01-31', t.acc('Maikhol MP'));
        raise exception 'FALLO: pagó desde una cuenta ajena';
  exception when insufficient_privilege then null; end;
end $$;

-- Adelanto de febrero sin sueldo acordado todavía
select public.ensure_salary(t.partner('Joni'), '2027-02-01');
select public.pay_obligation(t.salary('Joni', '2027-02-01'), 100000, '2027-02-05', t.acc('Joni Santander'));
do $$ begin
  assert (t.ob(t.salary('Joni', '2027-02-01'))).state = 'a_definir';
  assert (t.ob(t.salary('Joni', '2027-02-01'))).advances = 100000;
  assert t.ledger('sueldos_por_pagar', 'Joni') = 150000; -- 250000 de enero − 100000 adelantado
end $$;
select t.as_user('maru@meraki.test');
select public.set_salary(t.partner('Joni'), '2027-02-01', 800000);
do $$ begin
  assert t.pending(t.salary('Joni', '2027-02-01')) = 700000;
  assert t.ledger('sueldos_por_pagar', 'Joni') = 950000;
end $$;
-- Corregir el importe: revierte el devengamiento anterior y genera el nuevo
select public.set_salary(t.partner('Joni'), '2027-02-01', 820000);
do $$ begin
  assert t.pending(t.salary('Joni', '2027-02-01')) = 720000;
  assert t.ledger('sueldos_por_pagar', 'Joni') = 970000;
  assert (select count(*) from public.operations where obligation_id = t.salary('Joni', '2027-02-01')
            and kind::text = 'remuneracion' and status = 'anulado') = 1;
  -- el devengamiento no se anula desde Movimientos
  begin perform public.void_operation((select accrual_operation_id from public.obligations where id = t.salary('Joni', '2027-02-01')), 'probando');
        raise exception 'FALLO: anuló un devengamiento desde movimientos';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- 8. Maru participa en dos rodajes y se generan dos adicionales
select public.generate_recurring_obligations(); -- (nada configurado todavía)
update public.settings set value = value || '{"importe": 50000}' where key = 'adicional_rodaje';
select t.as_user('joni@meraki.test');
do $$ begin
  begin update public.settings set value = value || '{"importe": 1}' where key = 'adicional_rodaje';
        if (select value ->> 'importe' from public.settings where key = 'adicional_rodaje') = '1' then
          raise exception 'FALLO: un socio cambió el adicional'; end if;
  exception when insufficient_privilege then null; end;
end $$;
select t.as_user('maru@meraki.test');
-- Maru carga su rodaje: queda pendiente de confirmación... salvo que sea admin (lo es)
select public.register_shoot(t.prj('Video institucional'), '2027-01-20');
-- Un rodaje de varios días sin criterio definido se rechaza
do $$ begin
  begin perform public.register_shoot(t.prj('Video institucional'), '2027-01-25', '2027-01-26');
        raise exception 'FALLO: rodaje de varios días sin criterio';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
update public.members set role = 'socio' where email = 'maru@meraki.test';
-- Ahora Maru no es admin: su jornada queda pendiente hasta que otro la confirme
select public.register_shoot(t.prj('Video institucional'), '2027-01-22');
do $$ begin
  assert (select status from public.shoot_days where shoot_date = '2027-01-22') = 'pendiente';
  begin perform public.confirm_shoot_day((select id from public.shoot_days where shoot_date = '2027-01-22'));
        raise exception 'FALLO: Maru confirmó su propia jornada';
  exception when insufficient_privilege then null; end;
end $$;
select t.as_user('maikhol@meraki.test');
select public.confirm_shoot_day((select id from public.shoot_days where shoot_date = '2027-01-22'));
reset role;
update public.members set role = 'admin' where email = 'maru@meraki.test';
set role authenticated;
select t.as_user('maru@meraki.test');
do $$ begin
  assert (select count(*) from public.obligations where kind = 'adicional_rodaje' and voided_at is null) = 2;
  assert t.ledger('adicionales_por_pagar', 'Maru') = 100000;
  assert (select sum(extras_due) from public.v_partner_dues where name = 'Maru' and currency = 'ARS') = 100000;
  -- una sola jornada por día
  begin perform public.register_shoot(t.prj('Video institucional'), '2027-01-20');
        raise exception 'FALLO: jornada duplicada';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
-- Criterio configurable: por jornada genera un adicional por día; por rodaje, uno
update public.settings set value = value || '{"criterio": "por_jornada"}' where key = 'adicional_rodaje';
select public.register_shoot(t.prj('Video institucional'), '2027-02-01', '2027-02-03');
update public.settings set value = value || '{"criterio": "por_rodaje"}' where key = 'adicional_rodaje';
select public.register_shoot(t.prj('Video institucional'), '2027-02-10', '2027-02-11');
do $$ begin
  assert (select count(*) from public.shoot_days where shoot_date between '2027-02-01' and '2027-02-03') = 3;
  assert (select count(*) from public.shoot_days where shoot_date = '2027-02-10' and end_date = '2027-02-11') = 1;
  assert t.ledger('adicionales_por_pagar', 'Maru') = 50000 * 6;
  begin perform public.register_shoot(t.prj('Video institucional'), '2027-02-11');
        raise exception 'FALLO: superposición con un rodaje de varios días';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
-- El importe nuevo no cambia las jornadas ya cargadas
update public.settings set value = value || '{"importe": 60000}' where key = 'adicional_rodaje';
do $$ begin assert t.ledger('adicionales_por_pagar', 'Maru') = 300000; end $$;

-- 9. Se paga un adicional parcialmente
select public.pay_obligation((select obligation_id from public.shoot_days where shoot_date = '2027-01-20'),
                             20000, '2027-01-31', t.acc('Maru Galicia'));
do $$ begin
  assert t.pending((select obligation_id from public.shoot_days where shoot_date = '2027-01-20')) = 30000;
  assert t.ledger('adicionales_por_pagar', 'Maru') = 280000;
  assert (select pending from public.v_shoot_days where shoot_date = '2027-01-20') = 30000;
  -- con pagos no se anula
  begin perform public.void_shoot_day((select id from public.shoot_days where shoot_date = '2027-01-20'), 'error');
        raise exception 'FALLO: anuló una jornada con pagos';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
-- Anular una jornada sin pagos revierte su adicional
select public.void_shoot_day((select id from public.shoot_days where shoot_date = '2027-02-03' and status <> 'anulada'), 'No hubo rodaje ese día');
do $$ begin
  assert t.ledger('adicionales_por_pagar', 'Maru') = 230000;
  assert (select state from public.v_obligations o join public.shoot_days s on s.obligation_id = o.id
           where s.shoot_date = '2027-02-03') = 'anulado';
end $$;

-- 10. Notebook de Maru en 3 cuotas. 11. Una cuota futura es compromiso, no egreso.
select t.save('caja_n0', t.total());
select t.save('gastos_n0', (select coalesce(sum(balance), 0) from public.v_ledger_balances where kind = 'gasto' and currency = 'ARS'));
select public.create_equipment('Notebook Maru', '2027-01-10', 1000000, 'ARS', 3, '2027-02-10',
                               null, t.partner('Maru'));
do $$ begin
  assert t.total() = t.get('caja_n0'), 'la compra en cuotas movió la caja';
  assert (select coalesce(sum(balance), 0) from public.v_ledger_balances where kind = 'gasto' and currency = 'ARS') = t.get('gastos_n0');
  assert (select count(*) from public.obligations where kind = 'cuota') = 3;
  assert (select sum(amount) from public.obligations where kind = 'cuota') = 1000000;
  assert (select amount from public.obligations where kind = 'cuota' and installment_no = 3) = 333333.34;
  assert (select pending from public.v_equipment where name = 'Notebook Maru') = 1000000;
  assert (select pending from public.v_commitments_summary where kind = 'cuota' and currency = 'ARS') = 1000000;
end $$;
select public.pay_obligation((select id from public.obligations where kind = 'cuota' and installment_no = 1),
                             333333.33, '2027-02-10', t.acc('Maru Galicia'));
do $$ begin
  assert t.total() = t.get('caja_n0') - 333333.33;
  assert (select pending from public.v_equipment where name = 'Notebook Maru') = 666666.67;
  assert (select installments_paid from public.v_equipment where name = 'Notebook Maru') = 1;
  assert (select kind from public.operations where obligation_id = (select id from public.obligations where kind = 'cuota' and installment_no = 1)) = 'egreso';
end $$;

-- Gasto recurrente variable: el importe se confirma al pagar
insert into public.recurring_expenses (name, category_id, currency, amount, variable, frequency, start_date)
values ('Google Drive', t.cat('Gastos operativos'), 'ARS', 15000, true, 'mensual', '2027-01-05'),
       ('Monotributo Joni', t.cat('Obligaciones fiscales'), 'ARS', 40000, false, 'mensual', '2027-01-20');
update public.recurring_expenses set partner_id = t.partner('Joni') where name = 'Monotributo Joni';
select public.generate_recurring_obligations('2027-03-31');
select public.generate_recurring_obligations('2027-03-31'); -- idempotente
do $$ begin
  assert (select count(*) from public.obligations where kind = 'gasto_recurrente') = 6;
  assert (select sum(o.amount) from public.obligations o join public.recurring_expenses r on r.id = o.recurring_expense_id
           where r.name = 'Google Drive') = 45000;
end $$;
select public.pay_obligation((select o.id from public.obligations o join public.recurring_expenses r on r.id = o.recurring_expense_id
                               where r.name = 'Google Drive' and o.due_date = '2027-01-05'),
                             16250.50, '2027-01-05', t.acc('Maru Galicia'));
do $$
declare o public.v_obligations;
begin
  select * into o from public.v_obligations v where v.description = 'Google Drive' and v.due_date = '2027-01-05';
  assert o.amount = 16250.50 and o.state = 'pagado' and not o.estimated;
end $$;
-- Cambia el importe estimado: se actualizan sólo los vencimientos sin pagos
update public.recurring_expenses set amount = 17000 where name = 'Google Drive';
do $$ begin
  assert (select amount from public.obligations where description = 'Google Drive' and due_date = '2027-01-05') = 16250.50;
  assert (select amount from public.obligations where description = 'Google Drive' and due_date = '2027-03-05') = 17000;
end $$;
-- El monotributo de Joni lo paga Joni de su bolsillo: queda como reintegro
select t.as_user('joni@meraki.test');
select t.save('reint_joni', (select reimbursements_due from public.v_partner_positions where name = 'Joni' and currency = 'ARS'));
select public.pay_obligation((select id from public.obligations where description = 'Monotributo Joni' and due_date = '2027-01-20'),
                             40000, '2027-01-20', null, t.partner('Joni'));
do $$ begin
  assert (select reimbursements_due from public.v_partner_positions where name = 'Joni' and currency = 'ARS') = t.get('reint_joni') + 40000;
  assert (select state from public.v_obligations where description = 'Monotributo Joni' and due_date = '2027-01-20') = 'pagado';
end $$;

-- Vencimiento de proveedor imputado a un proyecto: el pago es costo del proyecto
select t.save('costo_p0', (select costs from public.v_projects where name = 'Video institucional'));
select public.create_vendor_obligation((select id from public.vendors order by name limit 1), 'Alquiler de luces',
                                       200000, 'ARS', '2027-02-28', null, t.prj('Video institucional'));
select public.pay_obligation((select id from public.obligations where description = 'Alquiler de luces'),
                             80000, '2027-02-20', t.acc('Joni Santander'));
do $$ begin
  assert (select costs from public.v_projects where name = 'Video institucional') = t.get('costo_p0') + 80000;
  assert t.pending((select id from public.obligations where description = 'Alquiler de luces')) = 120000;
  -- con pagos no se anula
  begin perform public.void_obligation((select id from public.obligations where description = 'Alquiler de luces'), 'error');
        raise exception 'FALLO: anuló un compromiso con pagos';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  -- el importe no baja de lo pagado
  begin perform public.update_obligation((select id from public.obligations where description = 'Alquiler de luces'), 50000, '2027-02-28');
        raise exception 'FALLO: importe menor a lo pagado';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
select public.update_obligation((select id from public.obligations where description = 'Alquiler de luces'), 210000, '2027-03-05');
do $$ begin assert t.pending((select id from public.obligations where description = 'Alquiler de luces')) = 130000; end $$;

-- Anular un pago (reversión) devuelve el saldo pendiente
select t.as_user('maru@meraki.test');
select public.void_operation((select id from public.operations where obligation_id =
                               (select id from public.obligations where description = 'Alquiler de luces') and kind = 'egreso'),
                             'Pago cargado dos veces');
do $$ begin
  assert t.pending((select id from public.obligations where description = 'Alquiler de luces')) = 210000;
  assert (select obligation_id from public.operations where kind = 'reversion' order by number desc limit 1)
         = (select id from public.obligations where description = 'Alquiler de luces');
end $$;

-- Disponible = caja real − compromisos (nunca resta dos veces lo pagado)
do $$
declare caja numeric; comp numeric;
begin
  caja := t.total();
  select sum(pending) into comp from public.v_commitments_summary where currency = 'ARS';
  assert comp = (select sum(pending) from public.v_obligations where currency = 'ARS' and voided_at is null)
              + (select sum(reimbursements_due + loans_due) from public.v_partner_positions where currency = 'ARS');
  assert comp > 0 and caja - comp < caja;
end $$;

-- Las tablas no se borran ni se escriben por fuera de las funciones
do $$ begin
  begin delete from public.obligations; raise exception 'FALLO: borrado de compromisos';
  exception when insufficient_privilege then null; end;
  begin insert into public.obligations (kind, description, category_id, amount) values ('proveedor', 'x', t.cat('Otros'), 1);
        raise exception 'FALLO: alta directa de compromiso';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.audit_log where table_name = 'obligations') > 10;
end $$;

-- Asientos siempre equilibrados
do $$ begin
  assert not exists (select 1 from public.journal_lines group by entry_id, currency having sum(debit) <> sum(credit));
end $$;

select t.as_user('ex@meraki.test');
do $$ begin
  assert (select count(*) from public.obligations) = 0;
  assert (select count(*) from public.v_obligations) = 0;
end $$;
reset role;
select 'OK: escenarios de Etapa 3' as resultado;
