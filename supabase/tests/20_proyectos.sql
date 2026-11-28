-- Escenarios de aceptación de la Etapa 2: proyectos, presupuestos, facturas y cobros.
-- Corre a continuación de 10_escenarios.sql (usa sus usuarios, cuentas y helpers).
\set ON_ERROR_STOP 1
reset role;
create table t.snap (k text primary key, v numeric);
grant all on t.snap to authenticated;
create or replace function t.save(p_k text, p_v numeric) returns void language sql as $$
  insert into t.snap values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
create or replace function t.get(p_k text) returns numeric language sql as $$ select v from t.snap where k = p_k $$;
create or replace function t.prj(p_name text) returns uuid language sql as $$ select id from public.projects where name = p_name $$;
create or replace function t.inv(p_num text) returns uuid language sql as $$
  select i.id from public.v_invoices i where i.number = p_num and not i.voided $$;
create or replace function t.cxc(p_cur text) returns numeric language sql as $$
  select coalesce((select balance from public.v_ledger_balances where role = 'cuentas_por_cobrar' and currency = p_cur), 0) $$;

set role authenticated;
select t.as_user('maru@meraki.test');

-- Alta de cliente y proyecto con el esquema 50/50 por defecto
insert into public.clients (name) values ('Cliente X');
insert into public.projects (name, client_id, service_type, start_date, end_date, status)
values ('Video institucional', (select id from public.clients where name = 'Cliente X'), 'Video', '2027-01-05', '2027-02-15', 'en_curso');
do $$ begin
  assert (select jsonb_array_length(payment_terms) from public.projects where name = 'Video institucional') = 2;
  assert (select (payment_terms -> 0 ->> 'pct')::numeric from public.projects where name = 'Video institucional') = 50;
  -- esquema inválido
  begin update public.projects set payment_terms = '[{"label":"A","pct":60},{"label":"B","pct":30}]' where name = 'Video institucional';
        raise exception 'FALLO: esquema que no suma 100';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin insert into public.projects (name, client_id, start_date, end_date)
        values ('Fechas mal', (select id from public.clients where name = 'Cliente X'), '2027-03-01', '2027-02-01');
        raise exception 'FALLO: fin antes del inicio';
  exception when check_violation then null; end;
end $$;

-- Presupuestos: versiones, uno solo aprobado, lo aprobado no se edita
insert into public.budgets (project_id, amount, status) values (t.prj('Video institucional'), 1000000, 'enviado');
update public.budgets set status = 'aprobado' where project_id = t.prj('Video institucional') and version = 1;
select t.as_user('joni@meraki.test');
insert into public.budgets (project_id, amount, notes) values (t.prj('Video institucional'), 1200000, 'Se agregó un día de rodaje');
update public.budgets set status = 'aprobado' where project_id = t.prj('Video institucional') and version = 2;
do $$ begin
  assert (select status from public.budgets where project_id = t.prj('Video institucional') and version = 1) = 'reemplazado';
  assert (select count(*) from public.budgets where project_id = t.prj('Video institucional') and status = 'aprobado') = 1;
  assert (select approved_budget from public.v_projects where name = 'Video institucional') = 1200000;
  assert (select to_invoice from public.v_projects where name = 'Video institucional') = 1200000;
  assert (select currency from public.budgets where version = 2 and project_id = t.prj('Video institucional')) = 'ARS';
  begin update public.budgets set amount = 1 where project_id = t.prj('Video institucional') and version = 2;
        raise exception 'FALLO: se editó un presupuesto aprobado';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin delete from public.budgets; raise exception 'FALLO: borrado de presupuestos';
  exception when insufficient_privilege then null; end;
end $$;

-- 1. Maru factura el anticipo: NO aumenta la caja, sí las cuentas por cobrar
select t.as_user('maru@meraki.test');
select t.save('caja0', t.total());
select public.create_invoice(t.prj('Video institucional'), t.partner('Maru'), 'A-0001-00000001', '2027-01-06', 600000,
                             '2027-01-20', 'Anticipo');
do $$ begin
  assert t.total() = t.get('caja0'), 'la factura cambió la caja';
  assert t.cxc('ARS') = 600000;
  assert (select invoiced from public.v_projects where name = 'Video institucional') = 600000;
  assert (select to_invoice from public.v_projects where name = 'Video institucional') = 600000;
  assert (select to_collect from public.v_projects where name = 'Video institucional') = 600000;
  assert (select state from public.v_invoices where number = 'A-0001-00000001') = 'emitida';
  assert (select coalesce(sum(balance),0) from public.v_ledger_balances where kind = 'ingreso' and currency = 'ARS') = 300999 + 600000;
end $$;

-- Cada socio carga sus propias facturas; número repetido rechazado; concepto debe existir
select t.as_user('joni@meraki.test');
do $$ begin
  begin perform public.create_invoice(t.prj('Video institucional'), t.partner('Maru'), 'X-1', '2027-01-06', 1);
        raise exception 'FALLO: Joni facturó a nombre de Maru';
  exception when insufficient_privilege then null; end;
  begin perform public.create_invoice(t.prj('Video institucional'), t.partner('Joni'), 'X-1', '2027-01-06', 1, null, 'Inventado');
        raise exception 'FALLO: concepto inexistente';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  -- antes de la fecha de inicio sólo administración (saldos previos)
  begin perform public.create_invoice(t.prj('Video institucional'), t.partner('Joni'), 'X-2', '2026-12-10', 1);
        raise exception 'FALLO: socio cargó factura previa al inicio';
  exception when insufficient_privilege then null; end;
  begin perform public.create_operation('factura', '2027-01-06', 1, 'x', null, null, t.partner('Joni'));
        raise exception 'FALLO: factura por create_operation';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin insert into public.invoices (project_id, operation_id, issuer_partner_id, number, issue_date, amount, currency, created_by)
        values (t.prj('Video institucional'), (select id from public.operations limit 1), t.partner('Joni'), 'h', '2027-01-06', 1, 'ARS', auth.uid());
        raise exception 'FALLO: insert directo de factura';
  exception when insufficient_privilege then null; end;
end $$;
select t.as_user('maru@meraki.test');
do $$ begin
  begin perform public.create_invoice(t.prj('Video institucional'), t.partner('Maru'), 'a-0001-00000001', '2027-01-07', 1);
        raise exception 'FALLO: número de factura repetido';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- Cobro parcial: aumenta la caja de la cuenta receptora y reduce lo pendiente
select t.save('maru0', t.bal('Maru Galicia'));
select public.register_collection(t.inv('A-0001-00000001'), 300000, '2027-01-10', t.acc('Maru Galicia'));
do $$ begin
  assert t.bal('Maru Galicia') = t.get('maru0') + 300000;
  assert t.total() = t.get('caja0') + 300000;
  assert t.cxc('ARS') = 300000;
  assert (select collected from public.v_invoices where number = 'A-0001-00000001') = 300000;
  assert (select outstanding from public.v_invoices where number = 'A-0001-00000001') = 300000;
  assert (select state from public.v_invoices where number = 'A-0001-00000001') = 'parcial';
  -- 17. un cobro no se cuenta dos veces: no se puede cobrar más que el saldo
  begin perform public.register_collection(t.inv('A-0001-00000001'), 300000.01, '2027-01-11', t.acc('Maru Galicia'));
        raise exception 'FALLO: cobro mayor al saldo';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin perform public.register_collection(t.inv('A-0001-00000001'), 10, '2027-01-11', t.acc('Wise USD'));
        raise exception 'FALLO: cobro en otra moneda';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin perform public.register_collection(t.inv('A-0001-00000001'), 10, '2027-01-05', t.acc('Maru Galicia'));
        raise exception 'FALLO: cobro antes de la emisión';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- Joni no puede cargar un cobro de una factura ajena en una cuenta ajena;
-- Maikhol sí puede cargar el que entró en su propia cuenta.
select t.as_user('joni@meraki.test');
do $$ begin
  begin perform public.register_collection(t.inv('A-0001-00000001'), 1, '2027-01-11', t.acc('Maru Galicia'));
        raise exception 'FALLO: cobro cargado por un tercero';
  exception when insufficient_privilege then null; end;
end $$;
select t.as_user('maikhol@meraki.test');
select public.register_collection(t.inv('A-0001-00000001'), 300000, '2027-01-12', t.acc('Maikhol MP'), 'Segunda parte del anticipo');
do $$ begin
  assert (select state from public.v_invoices where number = 'A-0001-00000001') = 'cobrada';
  assert t.cxc('ARS') = 0;
  assert (select collected from public.v_projects where name = 'Video institucional') = 600000;
end $$;

-- 2 / 12 / 18. Saldo final facturado por Joni; el cliente demora el pago
select t.as_user('joni@meraki.test');
select t.save('caja1', t.total());
select public.create_invoice(t.prj('Video institucional'), t.partner('Joni'), 'B-0002-00000045', '2027-02-15', 600000,
                             '2027-02-28', 'Saldo al finalizar');
do $$ begin
  assert t.total() = t.get('caja1'), 'factura impaga contada como caja';
  assert (select to_invoice from public.v_projects where name = 'Video institucional') = 0;
  assert (select to_collect from public.v_projects where name = 'Video institucional') = 600000;
  assert (select open_invoices from public.v_projects where name = 'Video institucional') = 1;
end $$;

-- Costos del proyecto: pagados desde la caja común y de bolsillo, con proveedor
select t.as_user('maru@meraki.test');
insert into public.vendors (name) values ('Rental SA');
select public.create_operation('egreso', '2027-01-15', 150000, 'Alquiler de cámara', t.acc('Maru Galicia'), null,
                               null, t.cat('Costos de producción'), 'Rental SA', 'confirmado', 'ARS', null, null,
                               t.prj('Video institucional'), (select id from public.vendors where name = 'Rental SA'));
select t.as_user('maikhol@meraki.test');
select public.create_operation('gasto_bolsillo', '2027-01-16', 20000, 'Catering rodaje', null, null,
                               t.partner('Maikhol'), t.cat('Costos de producción'), null, 'confirmado', 'ARS', null, null,
                               t.prj('Video institucional'));
-- Un gasto cargado sin proyecto se imputa después (sin tocar el libro mayor)
select t.as_user('joni@meraki.test');
select public.create_operation('egreso', '2027-01-17', 30000, 'Transporte equipo', t.acc('Joni Santander'), null,
                               null, t.cat('Costos de producción'));
select t.as_user('maikhol@meraki.test');
do $$ begin
  begin perform public.set_operation_project((select id from public.operations where description = 'Transporte equipo'), t.prj('Video institucional'));
        raise exception 'FALLO: imputó un gasto ajeno';
  exception when insufficient_privilege then null; end;
  begin perform public.create_operation('transferencia', '2027-01-17', 1, 'x', t.acc('Maikhol MP'), t.acc('Joni Santander'),
                               null, null, null, 'confirmado', 'ARS', null, null, t.prj('Video institucional'));
        raise exception 'FALLO: transferencia con proyecto';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
select t.as_user('joni@meraki.test');
select t.save('lines', (select count(*) from public.journal_lines));
select public.set_operation_project((select id from public.operations where description = 'Transporte equipo'), t.prj('Video institucional'));
do $$ begin
  assert (select count(*) from public.journal_lines) = t.get('lines'), 'imputar cambió el mayor';
  assert (select total from public.v_project_costs where project_id = t.prj('Video institucional') and currency = 'ARS') = 200000;
  assert (select paid from public.v_project_costs where project_id = t.prj('Video institucional') and currency = 'ARS') = 180000;
  assert (select out_of_pocket from public.v_project_costs where project_id = t.prj('Video institucional') and currency = 'ARS') = 20000;
  assert (select costs from public.v_projects where name = 'Video institucional') = 200000;
  -- lo confirmado sigue sin poder editarse en otros campos
  begin perform public.set_operation_project((select id from public.operations where description = 'Anticipo 50% proyecto X'), t.prj('Video institucional'));
        raise exception 'FALLO: imputó un ingreso';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- Anulaciones: sólo admin; una factura con cobros no se anula; el cobro se revierte
do $$ begin
  begin perform public.void_operation((select operation_id from public.v_invoices where number = 'B-0002-00000045'), 'error');
        raise exception 'FALLO: socio anuló una factura';
  exception when insufficient_privilege then null; end;
end $$;
select t.as_user('maru@meraki.test');
do $$ begin
  begin perform public.void_operation((select operation_id from public.v_invoices where number = 'A-0001-00000001'), 'Mal emitida');
        raise exception 'FALLO: anuló factura con cobros';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
select t.save('maik0', t.bal('Maikhol MP'));
select public.void_operation((select id from public.operations where description = 'Segunda parte del anticipo'), 'Cobro duplicado');
do $$ begin
  assert t.bal('Maikhol MP') = t.get('maik0') - 300000;
  assert (select state from public.v_invoices where number = 'A-0001-00000001') = 'parcial';
  assert (select collected from public.v_projects where name = 'Video institucional') = 300000;
end $$;
-- Anular la factura del saldo: deja de contar y el número se puede reutilizar
select public.void_operation((select operation_id from public.v_invoices where number = 'B-0002-00000045'), 'Importe mal cargado');
do $$ begin
  assert (select state from public.v_invoices where number = 'B-0002-00000045') = 'anulada';
  assert (select invoiced from public.v_projects where name = 'Video institucional') = 600000;
  assert (select to_invoice from public.v_projects where name = 'Video institucional') = 600000;
  assert t.cxc('ARS') = 300000;
end $$;
select public.create_invoice(t.prj('Video institucional'), t.partner('Joni'), 'B-0002-00000045', '2027-02-15', 600000,
                             null, 'Saldo al finalizar');
do $$ begin
  assert (select count(*) from public.invoices where number = 'B-0002-00000045') = 2;
  begin update public.projects set currency = 'USD' where name = 'Video institucional';
        raise exception 'FALLO: cambió la moneda con facturas';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;

-- Proyecto en dólares con esquema 30/70 y cobro en Wise
insert into public.clients (name) values ('Client Inc');
insert into public.projects (name, client_id, currency, payment_terms)
values ('Spot exterior', (select id from public.clients where name = 'Client Inc'), 'USD',
        '[{"label":"Anticipo","pct":30,"when":"inicio"},{"label":"Entrega","pct":70,"when":"finalizacion"}]');
insert into public.budgets (project_id, amount, status) values (t.prj('Spot exterior'), 5000, 'aprobado');
select public.create_invoice(t.prj('Spot exterior'), t.partner('Maru'), 'E-0001', '2027-01-20', 1500, null, 'Anticipo');
select t.save('wise0', t.bal('Wise USD'));
select public.register_collection(t.inv('E-0001'), 1500, '2027-01-25', t.acc('Wise USD'));
do $$ begin
  assert (select currency from public.invoices where number = 'E-0001') = 'USD';
  assert t.bal('Wise USD') = t.get('wise0') + 1500;
  assert t.cxc('USD') = 0;
  assert (select to_invoice from public.v_projects where name = 'Spot exterior') = 3500;
end $$;

-- Factura de antes del inicio (saldo a cobrar previo): sólo admin, contra apertura
select public.create_invoice(t.prj('Video institucional'), t.partner('Maru'), 'A-0001-00000000', '2026-12-10', 50000);
do $$ begin
  assert (select la.role from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
           join public.ledger_accounts la on la.id = l.ledger_account_id
           join public.invoices i on i.operation_id = e.operation_id where i.number = 'A-0001-00000000' and l.credit > 0)
         = 'apertura';
end $$;


-- Impuestos que descuenta el banco y saldo que llega meses después
select t.as_user('maru@meraki.test');
insert into public.projects (name, client_id, start_date)
values ('Campaña redes', (select id from public.clients where name = 'Cliente X'), '2027-01-10');
insert into public.budgets (project_id, amount, status) values (t.prj('Campaña redes'), 200000, 'aprobado');
select public.create_invoice(t.prj('Campaña redes'), t.partner('Maru'), 'A-0001-00000010', '2027-01-10', 100000, '2027-01-20', 'Anticipo');
select public.create_invoice(t.prj('Campaña redes'), t.partner('Maru'), 'A-0001-00000011', '2027-01-31', 100000, '2027-02-10', 'Saldo al finalizar');
select t.save('maru1', t.bal('Maru Galicia'));
select t.save('cxc1', t.cxc('ARS'));
-- Anticipo: el banco descontó 1.200 de impuestos; la factura queda saldada y entra el neto
select public.register_collection(t.inv('A-0001-00000010'), 100000, '2027-01-15', t.acc('Maru Galicia'), null, 1200);
do $$ begin
  assert t.bal('Maru Galicia') = t.get('maru1') + 98800, 'la caja no refleja el neto';
  assert (select state from public.v_invoices where number = 'A-0001-00000010') = 'cobrada';
  assert (select outstanding from public.v_invoices where number = 'A-0001-00000010') = 0;
  assert (select bank_fees from public.v_invoices where number = 'A-0001-00000010') = 1200;
  assert (select net_received from public.v_invoices where number = 'A-0001-00000010') = 98800;
  assert t.cxc('ARS') = t.get('cxc1') - 100000;
  assert (select balance from public.v_ledger_balances v join public.categories c on c.id = v.category_id
           where c.name = 'Impuestos bancarios' and v.currency = 'ARS') = 1200;
  assert (select bank_fees from public.v_project_costs where project_id = t.prj('Campaña redes') and currency = 'ARS') = 1200;
  assert (select costs from public.v_projects where name = 'Campaña redes') = 1200;
  begin perform public.register_collection(t.inv('A-0001-00000011'), 100, '2027-02-01', t.acc('Maru Galicia'), null, 100);
        raise exception 'FALLO: descuento igual al cobro';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
end $$;
-- El saldo final llega en dos partes, la última en abril (meses después de la factura)
select public.register_collection(t.inv('A-0001-00000011'), 40000, '2027-03-05', t.acc('Maru Galicia'));
do $$ begin
  assert (select state from public.v_invoices where number = 'A-0001-00000011') in ('vencida', 'parcial');
  assert (select outstanding from public.v_invoices where number = 'A-0001-00000011') = 60000;
  assert (select days_outstanding from public.v_invoices where number = 'A-0001-00000011')
       = greatest((now() at time zone 'America/Argentina/Buenos_Aires')::date - date '2027-01-31', 0);
  assert (select days_overdue from public.v_invoices where number = 'A-0001-00000011')
       = greatest((now() at time zone 'America/Argentina/Buenos_Aires')::date - date '2027-02-10', 0);
  assert (select days_overdue from public.v_invoices where number = 'A-0001-00000010') is null;
end $$;
select public.register_collection(t.inv('A-0001-00000011'), 60000, '2027-04-20', t.acc('Maru Galicia'), null, 700);
do $$ begin
  assert (select state from public.v_invoices where number = 'A-0001-00000011') = 'cobrada';
  assert (select collected from public.v_projects where name = 'Campaña redes') = 200000;
  assert (select to_collect from public.v_projects where name = 'Campaña redes') = 0;
end $$;
-- Anular un cobro con descuento revierte también el gasto
select t.save('maru2', t.bal('Maru Galicia'));
select public.void_operation((select id from public.operations where kind = 'cobro' and effective_date = '2027-04-20'), 'Prueba');
do $$ begin
  assert t.bal('Maru Galicia') = t.get('maru2') - 59300;
  assert (select bank_fees from public.v_project_costs where project_id = t.prj('Campaña redes') and currency = 'ARS') = 1200;
  assert (select outstanding from public.v_invoices where number = 'A-0001-00000011') = 60000;
end $$;

-- Libro mayor equilibrado; auditoría de las tablas nuevas
do $$ begin
  assert not exists (select currency from public.journal_lines group by currency having sum(debit) <> sum(credit));
  assert not exists (select entry_id from public.journal_lines group by entry_id, currency having sum(debit) <> sum(credit));
  assert (select count(*) from public.audit_log where table_name = 'invoices') >= 5;
  assert (select count(*) from public.audit_log where table_name = 'projects') >= 2;
  assert (select count(*) from public.audit_log where table_name = 'operations' and action = 'update'
            and old_data ->> 'project_id' is null and new_data ->> 'project_id' is not null) = 1;
end $$;

-- Un no-miembro no ve proyectos ni facturas
select t.as_user('ex@meraki.test');
do $$ begin
  assert (select count(*) from public.projects) = 0;
  assert (select count(*) from public.v_invoices) = 0;
  assert (select count(*) from public.v_projects) = 0;
end $$;
reset role;
select 'OK: escenarios de Etapa 2' as resultado;
