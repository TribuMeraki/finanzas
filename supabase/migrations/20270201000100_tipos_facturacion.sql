-- Etapa 2 (1/2): nuevos tipos de operación. Va en una migración aparte porque
-- Postgres no permite usar un valor de enum nuevo en la misma transacción.
alter type public.operation_kind add value if not exists 'factura'; -- emisión: cuentas por cobrar ↔ ingresos; no toca la caja
alter type public.operation_kind add value if not exists 'cobro';   -- cobro de una factura: entra dinero a la cuenta receptora
