# Meraki Finanzas

Aplicación web privada para administrar las finanzas internas de Meraki. Esta versión cubre la **Etapa 1: núcleo financiero**
del documento maestro: socios y cuentas, registro de movimientos, ingresos y egresos, transferencias, gastos pagados de
bolsillo, saldo consolidado, conciliación, historial y comprobantes. Incluye pesos (ARS) y dólares (USD).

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
migraciones y corre los escenarios de aceptación (apertura, cobros, transferencias, gasto de bolsillo y reintegro,
conciliación con ajuste, reversión, permisos, cobros en USD, comisiones y cambio USD→ARS).

```bash
# con un Postgres local y un usuario con permiso para crear bases
./supabase/tests/run.sh
```
 
## Fuera de esta etapa

Proyectos, facturas y cobranza (Etapa 2); sueldos, adicional de Maru, cuotas y gastos recurrentes (Etapa 3); cierres
mensuales e informes PDF/Excel (Etapa 4). Sueldos y adicional de Maru quedan sin importe hasta que los socios lo definan.
 
 
