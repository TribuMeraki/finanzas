import type { OperationKind, OperationStatus } from "./types";

export const KIND_LABEL: Record<OperationKind, string> = {
  apertura: "Saldo inicial",
  ingreso: "Ingreso",
  egreso: "Egreso",
  transferencia: "Transferencia",
  gasto_bolsillo: "Gasto de bolsillo",
  reintegro: "Reintegro a socio",
  aporte: "Aporte de socio",
  prestamo_recibido: "Préstamo de socio",
  devolucion_prestamo: "Devolución de préstamo",
  cambio_moneda: "Cambio de moneda",
  ajuste_conciliacion: "Ajuste de conciliación",
  factura: "Factura emitida",
  cobro: "Cobro de factura",
  remuneracion: "Sueldo o adicional generado",
  pago_remuneracion: "Pago de sueldo o adicional",
  reversion: "Reversión",
};

export const STATUS_LABEL: Record<OperationStatus, string> = {
  borrador: "Borrador",
  pendiente: "Pendiente",
  confirmado: "Confirmado",
  anulado: "Anulado",
};

export type Field = "from" | "to" | "partner" | "category" | "counterparty" | "currency" | "fee" | "amount_to" | "project";

export interface Shortcut {
  slug: string;
  title: string;
  hint: string;
  kind: OperationKind;
  fields: Field[];
  categoryKind?: "ingreso" | "gasto";
  defaultCategory?: string;
  labels?: Partial<Record<Field, string>>;
  /** Si está, el atajo lleva a otra pantalla (facturas y cobros). */
  href?: string;
}

/** Atajos del botón "Registrar movimiento" (sección 9 del documento maestro). */
export const SHORTCUTS: Shortcut[] = [
  {
    slug: "cobro",
    title: "Recibí dinero de un cliente",
    hint: "Cobro total o parcial de una factura",
    kind: "cobro",
    fields: [],
    href: "/facturas?estado=pendientes",
  },
  {
    slug: "factura",
    title: "Emití una factura",
    hint: "No mueve la caja: queda por cobrar",
    kind: "factura",
    fields: [],
    href: "/facturas/nueva",
  },
  {
    slug: "sueldo",
    title: "Pagué un sueldo o adelanto",
    hint: "Total, parcial o adelanto a un socio",
    kind: "pago_remuneracion",
    fields: [],
    href: "/sueldos",
  },
  {
    slug: "compromiso",
    title: "Pagué una cuota, servicio o vencimiento",
    hint: "Cuotas, gastos recurrentes, proveedores con fecha",
    kind: "egreso",
    fields: [],
    href: "/compromisos",
  },
  {
    slug: "rodaje",
    title: "Hubo un rodaje con adicional",
    hint: "Registra la jornada y genera el adicional",
    kind: "remuneracion",
    fields: [],
    href: "/rodajes",
  },
  {
    slug: "proveedor",
    title: "Pagué un proveedor",
    hint: "Desde la cuenta de un socio",
    kind: "egreso",
    fields: ["from", "category", "counterparty", "project"],
    categoryKind: "gasto",
    defaultCategory: "Costos de producción",
    labels: { from: "¿Desde qué cuenta?", counterparty: "Proveedor" },
  },
  {
    slug: "gasto",
    title: "Registré un gasto",
    hint: "Servicios, software, impuestos…",
    kind: "egreso",
    fields: ["from", "category", "counterparty", "project"],
    categoryKind: "gasto",
    defaultCategory: "Gastos operativos",
    labels: { from: "¿Desde qué cuenta?", counterparty: "Proveedor o servicio (opcional)" },
  },
  {
    slug: "bolsillo",
    title: "Pagué con dinero propio",
    hint: "Meraki te lo debe reintegrar",
    kind: "gasto_bolsillo",
    fields: ["partner", "currency", "category", "counterparty", "project"],
    categoryKind: "gasto",
    defaultCategory: "Costos de producción",
    labels: { partner: "¿Quién lo pagó?", counterparty: "Proveedor (opcional)" },
  },
  {
    slug: "transferencia",
    title: "Transferencia entre cuentas",
    hint: "Entre socios o Wise → Fiwind; no cambia el total",
    kind: "transferencia",
    fields: ["from", "to", "fee"],
    labels: { from: "Sale de", to: "Entra en" },
  },
  {
    slug: "cambio",
    title: "Cambié dólares a pesos",
    hint: "Ej.: en Fiwind, sólo lo que falta",
    kind: "cambio_moneda",
    fields: ["from", "to", "amount_to", "fee"],
    labels: { from: "Cuenta en dólares", to: "Cuenta en pesos que recibe" },
  },
  {
    slug: "reintegro",
    title: "Reintegro a un socio",
    hint: "Devolver un gasto de bolsillo",
    kind: "reintegro",
    fields: ["partner", "from"],
    labels: { partner: "¿A quién se le reintegra?", from: "¿Desde qué cuenta?" },
  },
  {
    slug: "prestamo",
    title: "Préstamo de un socio",
    hint: "Meraki queda debiendo",
    kind: "prestamo_recibido",
    fields: ["partner", "to"],
    labels: { partner: "¿Quién presta?", to: "¿En qué cuenta entra?" },
  },
  {
    slug: "aporte",
    title: "Aporte de un socio",
    hint: "Capital que no se devuelve",
    kind: "aporte",
    fields: ["partner", "to"],
    labels: { partner: "¿Quién aporta?", to: "¿En qué cuenta entra?" },
  },
  {
    slug: "ingreso",
    title: "Otro ingreso (sin factura)",
    hint: "Intereses, ventas de equipo, otros",
    kind: "ingreso",
    fields: ["to", "category", "counterparty"],
    categoryKind: "ingreso",
    defaultCategory: "Otros ingresos",
    labels: { to: "¿En qué cuenta entró?", counterparty: "De quién (opcional)" },
  },
  {
    slug: "devolucion",
    title: "Devolución de préstamo",
    hint: "Meraki le devuelve a un socio",
    kind: "devolucion_prestamo",
    fields: ["partner", "from"],
    labels: { partner: "¿A quién se le devuelve?", from: "¿Desde qué cuenta?" },
  },
];

/** Efecto de una operación sobre la caja consolidada: +1 entra, -1 sale, 0 neutro. */
export function cashDirection(kind: OperationKind, from: string | null, to: string | null): -1 | 0 | 1 {
  if (kind === "transferencia" || kind === "gasto_bolsillo" || kind === "cambio_moneda" || kind === "factura" || kind === "remuneracion") return 0;
  if (to && !from) return 1;
  if (from && !to) return -1;
  return 0;
}
