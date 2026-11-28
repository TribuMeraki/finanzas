-- Escenarios de aceptación de la Etapa 4: cierre mensual guiado, conciliación
-- al cierre, reserva, informe congelado, ajustes posteriores, reapertura,
-- evolución mensual y proyección de caja.
-- Corre a continuación de 10, 20 y 30 (usa sus usuarios, cuentas y helpers).
\set ON_ERROR_STOP 1
reset role;
create or replace function t.cash_at(p_date date, p_cur text default 'ARS') returns numeric language sql as $$
  select coalesce(sum(public.account_balance(id, p_date)), 0) from public.accounts where currency = p_cur $$;
create or replace function t.rep(p jsonb, p_section text, p_cur text, p_field text) returns numeric language sql as $$
  select (x ->> p_field)::numeric from jsonb_array_elements(p -> p_section) x where x ->> 'currency' = p_cur $$;
create or replace function t.closing(p_period date) returns uuid language sql as $$
  select id from public.monthly_closings where period = p_period and status <> 'reabierto' $$;
-- Concilia todas las cuentas al fin del mes con el saldo calculado (sin diferencias).
create or replace function t.reconcile_all(p_period date) returns void language plpgsql as $$
declare r record;
begin
  for r in select * from public.period_reconciliation(p_period) loop
    perform public.record_reconciliation(r.account_id, public.month_end(p_period), r.computed, null, false);
  end loop;
end $$;
create or replace function t.mark_review_steps(p_closing uuid) returns void language plpgsql as $$
declare s text;
begin
  foreach s in array array['facturas_cobros', 'gastos_proveedores', 'sueldos_adicionales', 'cuotas_compromisos', 'por_cobrar'] loop
    perform public.mark_closing_step(p_closing, s, null);
  end loop;
end $$;
grant execute on all functions in schema t to authenticated;

set role authenticated;
select t.as_user('maru@meraki.test');

-- No se cierra un mes que no terminó ni uno anterior al inicio del registro
set meraki.today = '2027-01-20';
do $$ begin
  begin perform public.start_closing('2027-01-01'); raise exception 'FALLO: cerró un mes en curso';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin perform public.start_closing('2026-12-01'); raise exception 'FALLO: cierre anterior al inicio';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
set meraki.today = '2027-04-10';

-- Un socio no cierra períodos (permiso "cerrar_periodos", admin por defecto)
select t.as_user('joni@meraki.test');
do $$ begin
  begin perform public.start_closing('2027-01-01'); raise exception 'FALLO: un socio inició un cierre';
  exception when insufficient_privilege then null; end;
  assert (select (value ->> 'cerrar_periodos')::boolean from public.settings where key = 'permisos') = false;
end $$;
select t.as_user('maru@meraki.test');

-- Informe de enero: verificable contra el libro mayor
select public.start_closing('2027-01-01');
do $$
declare r jsonb := public.period_report('2027-01-01');
begin
  assert t.closing('2027-01-01') = public.start_closing('2027-01-01'), 'start_closing no es idempotente';
  assert (r -> 'checks' ->> 'cash_identity')::boolean, 'caja inicial + entradas − salidas ≠ caja final';
  assert (r -> 'checks' ->> 'flows_match')::boolean, 'el flujo por tipo no explica la variación de caja';
  assert (r -> 'checks' ->> 'ledger_balanced')::boolean;
  assert t.rep(r, 'cash', 'ARS', 'opening') = t.cash_at('2026-12-31'), 'caja inicial';
  assert t.rep(r, 'cash', 'ARS', 'closing') = t.cash_at('2027-01-31'), 'caja final';
  assert t.rep(r, 'cash', 'USD', 'closing') = t.cash_at('2027-01-31', 'USD'), 'caja final USD';
  assert (r -> 'previous_closing') = 'null'::jsonb;
  -- resultado = ingresos − gastos del libro mayor en el mes
  assert t.rep(r, 'result', 'ARS', 'result') =
         (select coalesce(sum(case when la.kind = 'ingreso' then l.credit - l.debit else l.credit - l.debit end), 0)
            from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
            join public.ledger_accounts la on la.id = l.ledger_account_id
           where la.kind in ('ingreso', 'gasto') and l.currency = 'ARS' and e.entry_date between '2027-01-01' and '2027-01-31');
  -- compromisos pendientes al cierre incluyen el sueldo parcial de Joni
  assert exists (select 1 from jsonb_array_elements(r -> 'obligations') o where o ->> 'description' like 'Sueldo Joni 01/2027'
                   and (o ->> 'pending')::numeric = 250000);
  -- el informe es determinístico
  assert (r - 'generated_at') = (public.period_report('2027-01-01') - 'generated_at');
end $$;

-- Paso 3: sin saldos reales informados no se avanza
do $$ begin
  begin perform public.mark_closing_step(t.closing('2027-01-01'), 'saldos_reales');
        raise exception 'FALLO: confirmó saldos sin conciliar';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin perform public.mark_closing_step(t.closing('2027-01-01'), 'informe');
        raise exception 'FALLO: informe sin los pasos previos';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- 14. Se detecta una diferencia entre el saldo bancario y el registrado
select t.reconcile_all('2027-01-01');
select public.record_reconciliation(t.acc('Maikhol MP'), '2027-01-31', public.account_balance(t.acc('Maikhol MP'), '2027-01-31') - 1500,
                                    null, false);
do $$ begin
  assert (select difference from public.period_reconciliation('2027-01-01') where name = 'Maikhol MP') = -1500;
  perform public.mark_closing_step(t.closing('2027-01-01'), 'saldos_reales');
  begin perform public.mark_closing_step(t.closing('2027-01-01'), 'diferencias');
        raise exception 'FALLO: aceptó una diferencia sin explicación';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
-- Se resuelve con un ajuste de conciliación (admin): la diferencia pasa a 0
select public.record_reconciliation(t.acc('Maikhol MP'), '2027-01-31', public.account_balance(t.acc('Maikhol MP'), '2027-01-31') - 1500,
                                    'Comisión de Mercado Pago no registrada', true);
do $$ begin
  assert (select difference from public.period_reconciliation('2027-01-01') where name = 'Maikhol MP') = 0;
  assert (public.period_report('2027-01-01') -> 'checks' ->> 'cash_identity')::boolean;
end $$;
select public.mark_closing_step(t.closing('2027-01-01'), 'diferencias');
select t.mark_review_steps(t.closing('2027-01-01'));

-- Paso 8: la reserva es parte de la caja, nunca dinero adicional
do $$
declare p jsonb := public.reserve_proposal('2027-01-01');
begin
  assert (p -> 'ARS' ->> 'opening')::numeric = 0;
  assert (p -> 'ARS' ->> 'proposed')::numeric =
         least(greatest((p -> 'ARS' ->> 'result')::numeric, 0), greatest((p -> 'ARS' ->> 'available')::numeric, 0));
  assert (p -> 'ARS' ->> 'cash')::numeric = t.cash_at('2027-01-31');
  begin perform public.set_closing_reserve(t.closing('2027-01-01'), (p -> 'ARS' ->> 'cash')::numeric + 1, null, 'más que la caja');
        raise exception 'FALLO: reserva mayor que la caja';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin perform public.set_closing_reserve(t.closing('2027-01-01'), 1, null, null);
        raise exception 'FALLO: reserva distinta de la propuesta sin nota';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
select public.set_closing_reserve(t.closing('2027-01-01'), 100000, null, 'Reservamos 100.000 por decisión de los socios');

-- Sin el paso 9 no se cierra; con todos los pasos, sí
do $$ begin
  begin perform public.close_period(t.closing('2027-01-01')); raise exception 'FALLO: cerró sin el informe';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
select public.mark_closing_step(t.closing('2027-01-01'), 'informe');

-- Febrero no se cierra antes que enero
select public.start_closing('2027-02-01');
do $$ begin
  begin perform public.close_period(t.closing('2027-02-01')); raise exception 'FALLO: cerró febrero antes que enero';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- 13. Se cierra un mes y el siguiente comienza con el saldo correcto.
-- El cierre no crea ingresos, egresos ni asientos: sólo congela el informe.
select t.save('entries_pre_close', (select count(*) from public.journal_entries));
select t.save('caja_pre_close', t.total());
select public.close_period(t.closing('2027-01-01'), 'Primer cierre');
do $$
declare
  s jsonb := (select snapshot from public.monthly_closings where id = t.closing('2027-01-01'));
  f jsonb := public.period_report('2027-02-01');
begin
  assert (select count(*) from public.journal_entries) = t.get('entries_pre_close'), 'el cierre generó asientos';
  assert t.total() = t.get('caja_pre_close'), 'el cierre cambió la caja';
  assert (select status from public.monthly_closings where id = t.closing('2027-01-01')) = 'cerrado';
  assert (s -> 'reserve' -> 'confirmed' -> 'ARS' ->> 'amount')::numeric = 100000;
  assert t.rep(s, 'cash', 'ARS', 'closing') = t.cash_at('2027-01-31');
  -- saldo inicial de febrero = saldo final congelado de enero (por cuenta y total)
  assert t.rep(f, 'cash', 'ARS', 'opening') = t.rep(s, 'cash', 'ARS', 'closing');
  assert t.rep(f, 'cash', 'ARS', 'opening_closed') = t.rep(s, 'cash', 'ARS', 'closing');
  assert t.rep(f, 'cash', 'USD', 'opening') = t.rep(s, 'cash', 'USD', 'closing');
  assert not exists (select 1 from jsonb_array_elements(f -> 'accounts') a
                      where (a ->> 'opening')::numeric is distinct from (a ->> 'opening_closed')::numeric);
  assert (f -> 'previous_closing' ->> 'id')::uuid = t.closing('2027-01-01');
  -- la reserva de febrero parte de la de enero
  assert (public.reserve_proposal('2027-02-01') -> 'ARS' ->> 'opening')::numeric = 100000;
end $$;

-- Lo cerrado es inmutable (ni siquiera el dueño de la tabla lo edita)
reset role;
do $$ begin
  begin update public.monthly_closings set snapshot = '{}'::jsonb where period = '2027-01-01' and status = 'cerrado';
        raise exception 'FALLO: editó un cierre';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin delete from public.monthly_closings; raise exception 'FALLO: borró un cierre';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
set role authenticated;
select t.as_user('joni@meraki.test');
do $$ begin
  update public.monthly_closings set status = 'reabierto';  -- sin política de escritura: no toca nada
  assert (select status from public.monthly_closings where id = t.closing('2027-01-01')) = 'cerrado';
  begin perform public.reopen_period(t.closing('2027-01-01'), 'quiero cambiarlo');
        raise exception 'FALLO: un socio reabrió';
  exception when insufficient_privilege then null; end;
end $$;

-- Un período cerrado no impide operar. Una operación fechada en enero,
-- cargada después del cierre, queda como ajuste posterior auditado.
select public.create_operation('egreso', '2027-01-28', 12345, 'Gasto de enero cargado tarde', t.acc('Joni Santander'),
                               null, null, t.cat('Gastos operativos'));
select public.create_operation('egreso', '2027-02-15', 1000, 'Gasto de febrero', t.acc('Joni Santander'),
                               null, null, t.cat('Gastos operativos'));
do $$
declare f jsonb := public.period_report('2027-02-01');
begin
  assert (select count(*) from public.period_adjustments) = 1, 'sólo el gasto de enero es ajuste';
  assert (select (cash_effect ->> 'ARS')::numeric from public.v_period_adjustments) = -12345;
  assert (select (result_effect ->> 'ARS')::numeric from public.v_period_adjustments) = -12345;
  assert (select closing_period from public.v_period_adjustments) = '2027-01-01';
  -- el informe congelado de enero no cambia; febrero arranca con el saldo recalculado
  assert t.rep(f, 'cash', 'ARS', 'opening') = t.rep(f, 'cash', 'ARS', 'opening_closed') - 12345;
  assert t.rep(f, 'cash', 'ARS', 'opening') = t.cash_at('2027-01-31');
  assert (public.period_report('2027-01-01') -> 'adjustments' -> 0 ->> 'description') = 'Gasto de enero cargado tarde';
  assert (select pending_adjustments from (select adjustments_pending as pending_adjustments from public.v_closings
                                            where id = t.closing('2027-01-01')) x) = 1;
  begin perform public.review_period_adjustment((select id from public.period_adjustments limit 1), 'ok');
        raise exception 'FALLO: un socio revisó un ajuste';
  exception when insufficient_privilege then null; end;
end $$;
select t.as_user('maru@meraki.test');
select public.review_period_adjustment((select id from public.period_adjustments limit 1), 'Gasto real de enero, cargado tarde');
do $$ begin
  assert (select reviewed_at is not null from public.period_adjustments limit 1);
  begin perform public.review_period_adjustment((select id from public.period_adjustments limit 1), 'otra vez');
        raise exception 'FALLO: revisó dos veces';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- Reabrir: sólo el último cierre vigente; el anterior queda como historial
do $$ begin
  begin perform public.reopen_period(t.closing('2027-01-01'), 'incluir el gasto tardío');
        raise exception 'FALLO: reabrió enero con febrero en curso';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
select public.reopen_period(t.closing('2027-02-01'), 'Descarto el cierre en curso');
select public.reopen_period(t.closing('2027-01-01'), 'Incluir el gasto tardío de enero');
do $$ begin
  assert t.closing('2027-01-01') is null;
  assert (select count(*) from public.monthly_closings where period = '2027-01-01' and status = 'reabierto') = 1;
  assert (select snapshot is not null from public.monthly_closings where period = '2027-01-01' and status = 'reabierto');
end $$;
-- Nuevo cierre de enero: el informe ya incluye el ajuste
select public.start_closing('2027-01-01');
select public.mark_closing_step(t.closing('2027-01-01'), 'saldos_reales');  -- las conciliaciones al 31/01 siguen ahí
do $$ begin
  -- pero ahora Joni tiene diferencia: el banco informó antes del gasto tardío
  assert (select difference from public.period_reconciliation('2027-01-01') where name = 'Joni Santander') = 12345;
  begin perform public.mark_closing_step(t.closing('2027-01-01'), 'diferencias');
        raise exception 'FALLO: diferencia nueva sin explicar';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
select public.record_reconciliation(t.acc('Joni Santander'), '2027-01-31', public.account_balance(t.acc('Joni Santander'), '2027-01-31'),
                                    'Saldo real informado de nuevo', false);
select public.mark_closing_step(t.closing('2027-01-01'), 'diferencias');
select t.mark_review_steps(t.closing('2027-01-01'));
select public.set_closing_reserve(t.closing('2027-01-01'), null, null, null);  -- acepta la propuesta
select public.mark_closing_step(t.closing('2027-01-01'), 'informe');
select public.close_period(t.closing('2027-01-01'));
do $$
declare f jsonb := public.period_report('2027-02-01');
begin
  assert t.rep(f, 'cash', 'ARS', 'opening') = t.rep(f, 'cash', 'ARS', 'opening_closed'), 'febrero arranca con el nuevo cierre';
  assert (select count(*) from public.monthly_closings where period = '2027-01-01') = 2;
  assert (public.reserve_proposal('2027-02-01') -> 'ARS' ->> 'opening')::numeric =
         (select (reserve -> 'ARS' ->> 'amount')::numeric from public.monthly_closings where id = t.closing('2027-01-01'));
end $$;

-- Evolución mensual y categorías: mismos números que el libro mayor
do $$ begin
  assert (select cash_closing from public.monthly_evolution('2027-01-01', '2027-03-01') where month = '2027-01-01' and currency = 'ARS')
         = t.cash_at('2027-01-31');
  assert (select cash_closing from public.monthly_evolution('2027-01-01', '2027-03-01') where month = '2027-02-01' and currency = 'ARS')
         = t.cash_at('2027-02-28');
  assert (select closed from public.monthly_evolution('2027-01-01', '2027-03-01') where month = '2027-01-01' and currency = 'ARS');
  assert not (select closed from public.monthly_evolution('2027-01-01', '2027-03-01') where month = '2027-02-01' and currency = 'ARS');
  assert (select sum(case when type = 'ingreso' then amount else -amount end) from public.monthly_categories('2027-02-01', '2027-02-01')
           where currency = 'ARS')
         = (select result from public.monthly_evolution('2027-02-01', '2027-02-01') where currency = 'ARS');
end $$;

-- Proyección de caja: parte de la caja de hoy y suma lo esperado
do $$
declare
  first_open numeric; last_close numeric; ins numeric; outs numeric;
begin
  select opening into first_open from public.cash_projection(3) where currency = 'ARS' order by month limit 1;
  select closing into last_close from public.cash_projection(3) where currency = 'ARS' order by month desc limit 1;
  select coalesce(sum(amount) filter (where direction = 'entrada'), 0), coalesce(sum(amount) filter (where direction = 'salida'), 0)
    into ins, outs from public.cash_projection_items(3) where currency = 'ARS';
  assert first_open = t.cash_at('2027-04-10'), 'la proyección no parte de la caja de hoy';
  assert last_close = first_open + ins - outs, 'la proyección no cierra';
  assert (select count(*) from public.cash_projection(3) where currency = 'ARS') = 3;
  -- la cuota 3 de la notebook (vence 10/04) es una salida de abril
  assert exists (select 1 from public.cash_projection_items(3) where kind = 'cuota' and month = '2027-04-01');
  -- un vencimiento ya pasado se proyecta en el mes actual, marcado como vencido
  assert not exists (select 1 from public.cash_projection_items(3) where month < '2027-04-01');
  assert exists (select 1 from public.cash_projection_items(3) where overdue);
  -- los gastos recurrentes futuros se estiman aunque no estén generados
  assert exists (select 1 from public.cash_projection_items(3) where kind = 'gasto_recurrente' and month = '2027-06-01');
end $$;

-- Sin ser miembro no se ve nada
select t.as_user('ex@meraki.test');
do $$ begin
  begin perform public.period_report('2027-01-01'); raise exception 'FALLO: un ex miembro vio el informe';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.monthly_closings) = 0;
  assert (select count(*) from public.cash_projection(3)) = 0;
  assert (select count(*) from public.monthly_evolution('2027-01-01', '2027-02-01')) = 0;
  assert (select count(*) from public.period_reconciliation('2027-01-01')) = 0;
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.journal_lines group by entry_id, currency having sum(debit) <> sum(credit));
  assert (select count(*) from public.audit_log where table_name = 'monthly_closings') > 5;
end $$;
reset meraki.today;
select 'OK: escenarios de Etapa 4' as resultado;
