# Meraki Finanzas

Aplicación web privada para administrar las finanzas internas de Meraki. Esta versión cubre la **Etapa 1: núcleo financiero**
(socios y cuentas, movimientos, transferencias, gastos de bolsillo, saldo consolidado, conciliación, historial y comprobantes)
la **Etapa 2: proyectos y facturación** (proyectos, presupuestos, facturas, cobros parciales, esquema de cobro 50/50
configurable, saldos por facturar y por cobrar, costos y proveedores por proyecto y resultado preliminar) y la **Etapa 3:
socios y compromisos** (sueldos variables por período con pagos parciales y adelantos, adicional por rodaje, reintegros y
préstamos de socios, gastos recurrentes, equipamiento en cuotas y vencimientos de proveedores) y la **Etapa 4: cierres
e informes** (cierre mensual guiado, conciliación con saldos reales, reserva acumulada, exportación PDF/Excel, informes,
comparación de períodos, alertas y proyección de caja). Pesos (ARS) y dólares (USD).

Stack: Next.js (App Router) + TypeScript + Tailwind · Supabase (Auth, Postgres, RLS, Storage) · Zod.

## Cómo funciona el dinero

- **Los saldos no se escriben nunca a mano.** Cada movimiento confirmado genera un asiento de doble partida en el libro
  mayor (`journal_entries` / `journal_lines`); los saldos se calculan sumando esas líneas.
- **Borrador / pendiente** no afecta saldos. **Confirmado** genera el asiento. **Anulado**: si estaba confirmado, se crea
  una **reversión** (asiento espejo) y el original queda en el historial; nada se borra ni se edita.
- **Transferencias** entre cuentas de la misma moneda: no cambian el total.
- **Gasto de bolsillo**: registra el gasto y lo que Meraki le debe al socio; no toca la caja. El **reintegro** cancela la deuda.
- **Préstamo / aporte de socio** y **devolución de préstamo**, separados de los ingresos.
- **Multimoneda**: cada cuenta tiene una moneda (una app con caja en pesos y en dólares, como Fiwind, se carga como dos
  cuentas). Las líneas del mayor llevan moneda y cada asiento se equilibra por moneda.
- **Cambio de moneda** (por ejemplo, USD→ARS en Fiwind): no es ingreso ni gasto. Se registra cuánto salió en USD, cuánto
  llegó en ARS y el tipo de cambio efectivo queda calculado. La pantalla incluye un estimador de cuántos USD convertir para
  cubrir un faltante en pesos.
- **Comisiones** (Wise, Fiwind, bancos): cada cuenta puede tener un % configurado que *sólo sugiere* la comisión; la real se
  confirma en cada transferencia o cambio y queda como gasto aparte. Total que sale del origen = importe + comisión.
- **Conciliación**: se informa el saldo real del banco o la app; se guarda la diferencia y, opcionalmente, un ajuste.
- **Apertura**: el registro empieza el 1/1/2027 (configurable). Los saldos al 31/12/2026 se cargan en la pantalla
  *Apertura*. Antes de la fecha de inicio sólo se admiten saldos iniciales.

## Proyectos, facturas y cobros (Etapa 2)

- **Proyecto**: cliente, tipo de servicio, moneda (ARS o USD), fechas, estado (propuesta, en curso, finalizado, cancelado)
  y **esquema de cobro**: 50% anticipo y 50% al finalizar por defecto; se puede cambiar por proyecto (100% al final,
  30/70, tres hitos…). Los porcentajes deben sumar 100.
- **Presupuestos** con versiones. Sólo uno aprobado por proyecto: al aprobar una versión nueva, la anterior queda como
  reemplazada. Lo aprobado no se edita.
- **Emitir una factura no toca la caja**: asiento *Cuentas por cobrar / Ingresos por servicios*. Cada factura lleva socio
  emisor, número, fechas, importe, moneda del proyecto y el hito al que corresponde.
- **Registrar un cobro sí**: asiento *Fondos de la cuenta receptora / Cuentas por cobrar*. Puede ser parcial; nunca supera
  el saldo de la factura; la cuenta debe ser de la misma moneda.
- **Impuestos que descuenta el banco**: al registrar el cobro se indica lo descontado. La factura se cancela por el
  importe bruto (no queda saldo falso), a la cuenta entra el neto y la diferencia es un gasto (categoría *Impuestos
  bancarios* por defecto, elegible) que también se imputa como costo del proyecto.
- **Cobros atrasados**: un saldo puede cobrarse en partes y meses después de la factura. Las facturas por cobrar muestran
  los días de atraso (desde el vencimiento, o desde la emisión si no tiene) y la antigüedad del saldo por tramos.
- **Saldos**: por facturar = presupuesto aprobado − facturado; por cobrar = facturado − cobrado (por proyecto, por cliente
  y en Inicio). Una factura no cobrada nunca aparece como dinero disponible.
- **Costos**: los egresos y gastos de bolsillo pueden imputarse a un proyecto y a un proveedor (al cargarlos o después,
  sin tocar el libro mayor). Se pagan desde la caja común, sin importar quién facturó.
- **Resultado preliminar** = facturado − costos directos imputados (y caja del proyecto = cobrado − pagado). No incluye
  sueldos, adicionales ni gastos generales; costos en otra moneda se muestran aparte, sin convertir.
- **Permisos**: cada socio carga sus propias facturas; un cobro lo carga quien emitió la factura o quien recibió el dinero
  en su cuenta. Anular facturas o cobros confirmados es del administrador (reversión; una factura con cobros no se anula
  hasta anular los cobros). Facturas con fecha anterior al inicio del registro (saldos a cobrar previos) sólo con el
  permiso de saldos iniciales, y se contabilizan contra *Saldos de apertura*.

## Socios y compromisos (Etapa 3)

- **Compromiso** = algo que Meraki tiene que pagar. Pendiente = importe − pagos confirmados. Inicio muestra
  **Disponible = caja real − compromisos pendientes** (por moneda), con el detalle por tipo y los próximos vencimientos.
- **Sueldos**: variables e individuales. Para cada socio y mes, quien tenga el permiso (admin por defecto) carga el
  importe acordado; eso **devenga** el sueldo (Gastos: Sueldos / Sueldos por pagar a X) sin tocar la caja. Los pagos
  pueden ser parciales o **adelantos** (aun sin sueldo acordado) y salen de la cuenta de Meraki elegida. Corregir el
  importe revierte el devengamiento anterior y genera el nuevo. Se ve acordado, pagado, adelantos, pendiente, pagado de
  más y fecha del último pago.
- **Adicional por rodaje**: importe fijo configurable (sin valor hasta que se cargue), quién lo cobra (Maru) y el
  **criterio para rodajes de varios días** (sin definir por defecto: un adicional por día, o uno por rodaje). Cada
  jornada se registra vinculada a un proyecto; al **confirmar la participación** (un admin u otro socio, no la
  beneficiaria) se genera el adicional como compromiso. Pagos parciales, total mensual y saldo pendiente. El importe
  queda fijado en cada jornada: cambiar la configuración no altera las ya cargadas.
- **Reintegros y préstamos de socios**: siguen siendo pasivos del libro mayor (Etapa 1) y se suman a los compromisos.
- **Gastos recurrentes** (Drive, IA, software, monotributos…): importe fijo o estimado, frecuencia, primer vencimiento,
  cuenta pagadora y categoría. Los vencimientos se generan solos hasta fin del mes siguiente. Si el importe es estimado,
  se corrige al pagar y ese pasa a ser el real. Un cambio en la plantilla actualiza sólo los vencimientos sin pagos.
- **Equipamiento y cuotas**: precio, cantidad e importe de cuotas (o total ÷ cuotas) y primer vencimiento. **Cada
  cuota futura es un compromiso, no un egreso**; recién al pagarla es un egreso. Saldo de financiación por equipo.
- **Proveedores y vencimientos**: un pago a un proveedor con fecha, opcionalmente de un proyecto (al pagarlo suma a sus
  costos). Pagos parciales.
- Cuotas, recurrentes y proveedores se pueden pagar desde una cuenta (egreso) o **de bolsillo** por un socio (queda el
  reintegro). Un pago se corrige anulándolo (reversión); un compromiso sin pagos se anula con motivo. Nada se borra.
- **Socios** muestra cuánto le debe Meraki a cada uno: sueldos, adicionales, reintegros y préstamos.
- **Permisos**: un pago lo registra quien tiene la cuenta que pagó, el socio que pagó de su bolsillo, el beneficiario
  del sueldo o adicional, o un admin. Cargar sueldos y configurar el adicional son del admin (ampliables en
  Configuración → Permisos). Anular algo ya devengado requiere el permiso de anular confirmados.

## Cierres e informes (Etapa 4)

- **Cierre mensual guiado** (Cierres): diez pasos (facturas y cobros, gastos y proveedores, saldos reales, diferencias,
  sueldos y adicionales, cuotas y compromisos, por cobrar, caja y reserva, informe, cierre). Se cierran en orden, desde
  el mes de inicio, y sólo cuando el mes terminó.
- **Cerrar no crea ingresos ni gastos**: congela el informe del mes (`monthly_closings.snapshot`) y ese saldo final es la
  caja inicial del mes siguiente. No genera asientos.
- **Un mes cerrado no bloquea**: se puede seguir cargando con fecha de ese mes. Esas operaciones quedan como **ajustes
  posteriores al cierre** (`period_adjustments`), se suman a la caja inicial del mes siguiente, aparecen como alerta y
  un admin las revisa con una nota. Para rehacer el informe congelado se reabre el último cierre (queda en el historial).
- **Conciliación**: para cerrar, cada cuenta activa necesita un saldo bancario al último día del mes; las diferencias se
  explican con una nota o con un ajuste de conciliación.
- **Reserva acumulada**: es una clasificación de la caja, no dinero extra ni un movimiento. Propuesta = reserva anterior +
  resultado del mes, entre 0 y lo disponible (caja − compromisos). El admin puede confirmar otro importe (nunca mayor que
  la caja) dejando una nota. En Inicio se ve lo libre después de la reserva.
- **Informes** (Informes): resumen y evolución mensual, facturación y cobranza, proyectos, gastos por categoría, socios,
  compromisos, proyección de caja a 3/6/12 meses (sólo con compromisos y cobros pendientes cargados, sin estimar) y
  comparación de dos meses. Cada mes se exporta a **PDF** y **Excel** (`/exportar/AAAA-MM/pdf|excel`).
- **Alertas** (Inicio e Informes): compromisos vencidos o por vencer en 7 días, facturas vencidas, mes anterior sin cerrar,
  ajustes posteriores sin revisar, caja proyectada negativa y reserva mayor que lo disponible. Todo por reglas fijas.
- Cerrar y reabrir es del admin (permiso `cerrar_periodos`, ampliable en Configuración → Permisos).

## Seguridad

- Ingreso con enlace mágico por correo. **El primer usuario que se registre queda como administrador**; los demás sólo
  pueden entrar si un administrador los invitó (lo hace cumplir un trigger en la base).
- RLS en todas las tablas. Las operaciones financieras sólo se escriben mediante funciones SQL (`create_operation`,
  `confirm_operation`, `void_operation`, `record_reconciliation`) que validan permisos y generan asientos equilibrados.
- Todos los socios ven todos los saldos y cargan sus propios cobros, gastos, pagos, transferencias y cambios sin
  trabas. Quedan para el administrador: anular lo confirmado, ajustes de conciliación, saldos iniciales y configuración
  (se puede ampliar en Configuración → Permisos).
- **Doble confirmación**: todo formulario que cambia datos muestra un resumen ("¿Estás seguro?") antes de guardar,
  incluidas reversiones, conciliaciones y cambios de configuración.
- Comprobantes en un bucket privado de Storage (`comprobantes`), con enlaces firmados temporales.
- Auditoría (`audit_log`) de altas, cambios y anulaciones en todas las tablas principales.

## Puesta en marcha

1. Proyecto Supabase: **finanzas** (`ivbgzmmftlddqpwzxwwy`, región São Paulo), con las migraciones de
   `supabase/migrations/` ya aplicadas. Para otro proyecto: `supabase db push` o pegarlas en orden en el SQL Editor.
3. En Supabase → Authentication → URL Configuration, agregar `https://TU-DOMINIO/auth/callback` (y
   `http://localhost:3000/auth/callback` para desarrollo) como Redirect URL.
4. Copiar `.env.example` a `.env.local` y completar URL y anon key.
5. `npm install` y `npm run dev`.
6. **Registrarse primero con el correo de quien va a administrar** (queda como admin), crear las cuentas en Configuración,
   invitar a los socios y cargar los saldos iniciales en Apertura (una sola vez, en conjunto, desde la cuenta admin).

En el celular se puede instalar desde el navegador ("Agregar a pantalla de inicio").

## Pruebas de la base

`supabase/tests/run.sh` crea un Postgres descartable, simula lo mínimo de Supabase (auth, roles, storage), aplica las
migraciones y corre los escenarios de aceptación: Etapa 1 (apertura, cobros, transferencias, gasto de bolsillo y reintegro,
conciliación con ajuste, reversión, permisos, cobros en USD, comisiones y cambio USD→ARS) y Etapa 2 (presupuestos y
versiones, factura que no mueve caja, cobros parciales y tope, permisos por socio, costos imputados, anulación de cobros y
facturas, proyecto en USD con esquema 30/70, factura previa al inicio) y Etapa 3 (sueldos distintos, sueldo parcial,
adelanto sin sueldo acordado y corrección del importe, dos rodajes con adicional, pago parcial de un adicional, criterios
de varios días, notebook en cuotas que no es egreso hasta pagarse, gasto recurrente variable, pago de bolsillo,
vencimiento de proveedor imputado a proyecto, anulación de pagos y disponible) y Etapa 4 (identidades del informe,
conciliación y diferencias, reserva, orden de cierre, cierre sin asientos, caja inicial = cierre anterior, inmutabilidad,
ajuste posterior al cierre y su revisión, reapertura, evolución y proyección). Cada migración se aplica en una sola
transacción, como en el SQL Editor de Supabase.

```bash
# con un Postgres local y un usuario con permiso para crear bases
./supabase/tests/run.sh
```
