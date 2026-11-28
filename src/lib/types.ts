export type OperationKind =
  | "apertura"
  | "ingreso"
  | "egreso"
  | "transferencia"
  | "gasto_bolsillo"
  | "reintegro"
  | "aporte"
  | "prestamo_recibido"
  | "devolucion_prestamo"
  | "cambio_moneda"
  | "ajuste_conciliacion"
  | "factura"
  | "cobro"
  | "remuneracion"
  | "pago_remuneracion"
  | "reversion";

export type OperationStatus = "borrador" | "pendiente" | "confirmado" | "anulado";

export interface Partner {
  id: string;
  name: string;
  active: boolean;
}

export interface Account {
  id: string;
  partner_id: string;
  name: string;
  bank: string | null;
  currency: "ARS" | "USD";
  fee_pct: string | null;
  active: boolean;
}

export interface Category {
  id: string;
  name: string;
  kind: "ingreso" | "gasto";
  active: boolean;
}

export interface Member {
  user_id: string;
  email: string;
  partner_id: string | null;
  role: "admin" | "socio";
  active: boolean;
}

export interface Operation {
  id: string;
  number: number;
  kind: OperationKind;
  status: OperationStatus;
  effective_date: string;
  amount: string;
  currency: "ARS" | "USD";
  amount_to: string | null;
  currency_to: "ARS" | "USD" | null;
  exchange_rate: string | null;
  fee_amount: string | null;
  description: string;
  from_account_id: string | null;
  to_account_id: string | null;
  partner_id: string | null;
  category_id: string | null;
  counterparty: string | null;
  reverses_id: string | null;
  project_id: string | null;
  vendor_id: string | null;
  invoice_id: string | null;
  obligation_id: string | null;
  is_advance: boolean;
  void_reason: string | null;
  created_by: string;
  created_at: string;
  confirmed_by: string | null;
  confirmed_at: string | null;
  voided_by: string | null;
  voided_at: string | null;
}

export interface AccountBalance {
  account_id: string;
  account_name: string;
  bank: string | null;
  currency: "ARS" | "USD";
  active: boolean;
  partner_id: string | null;
  partner_name: string | null;
  balance: string;
  last_reconciled_on: string | null;
  last_bank_balance: string | null;
  last_difference: string | null;
}

export interface PartnerPosition {
  partner_id: string;
  name: string;
  active: boolean;
  currency: "ARS" | "USD";
  custody_balance: string;
  reimbursements_due: string;
  loans_due: string;
  contributions: string;
}

export interface StatementLine {
  account_id: string;
  currency: "ARS" | "USD";
  operation_id: string;
  number: number;
  kind: OperationKind;
  status: OperationStatus;
  entry_date: string;
  description: string;
  counterparty: string | null;
  inflow: string;
  outflow: string;
  running_balance: string;
}

export interface ExchangeRate {
  operation_id: string;
  number: number;
  effective_date: string;
  usd: string;
  ars: string;
  exchange_rate: string;
}

export interface Reconciliation {
  id: string;
  account_id: string;
  as_of: string;
  bank_balance: string;
  computed_balance: string;
  difference: string;
  note: string | null;
  adjustment_operation_id: string | null;
  created_by: string;
  created_at: string;
}

export interface AuditEntry {
  id: number;
  table_name: string;
  record_id: string | null;
  action: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  actor: string | null;
  at: string;
}

export interface Attachment {
  id: string;
  operation_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string;
  created_at: string;
}

export type Currency = "ARS" | "USD";
export type ProjectStatus = "propuesta" | "en_curso" | "finalizado" | "cancelado";
export type BudgetStatus = "borrador" | "enviado" | "aprobado" | "rechazado" | "reemplazado";
export type InvoiceState = "emitida" | "parcial" | "vencida" | "cobrada" | "anulada";

export interface PaymentTerm {
  label: string;
  pct: number;
  when?: "inicio" | "finalizacion" | "otro";
}

export interface Client {
  id: string;
  name: string;
  notes: string | null;
  active: boolean;
}

export interface Vendor {
  id: string;
  name: string;
  notes: string | null;
  active: boolean;
}

export interface Project {
  id: string;
  number: number;
  name: string;
  client_id: string;
  service_type: string | null;
  description: string | null;
  currency: Currency;
  start_date: string | null;
  end_date: string | null;
  status: ProjectStatus;
  payment_terms: PaymentTerm[];
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectSummary extends Project {
  client_name: string;
  approved_budget: string | null;
  approved_version: number | null;
  invoiced: string;
  collected: string;
  to_invoice: string | null;
  to_collect: string;
  open_invoices: number;
  costs: string;
  has_other_currency_costs: boolean;
}

export interface Budget {
  id: string;
  project_id: string;
  version: number;
  amount: string;
  currency: Currency;
  status: BudgetStatus;
  issued_on: string | null;
  approved_on: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface InvoiceView {
  id: string;
  project_id: string;
  operation_id: string;
  issuer_partner_id: string;
  number: string;
  issue_date: string;
  due_date: string | null;
  amount: string;
  currency: Currency;
  concept: string | null;
  description: string | null;
  created_by: string;
  created_at: string;
  operation_number: number;
  project_name: string;
  client_id: string;
  client_name: string;
  issuer_name: string;
  voided: boolean;
  collected: string;
  outstanding: string;
  bank_fees: string;
  net_received: string;
  last_collected_on: string | null;
  /** Días desde la emisión, si queda saldo. */
  days_outstanding: number | null;
  /** Días de atraso respecto del vencimiento (o de la emisión si no tiene), si queda saldo. */
  days_overdue: number | null;
  state: InvoiceState;
}

export interface ProjectCost {
  project_id: string;
  currency: Currency;
  paid: string | null;
  out_of_pocket: string | null;
  bank_fees: string | null;
  total: string;
  operations: number;
}

// ---------------------------------------------------------------------
// Etapa 3: compromisos
// ---------------------------------------------------------------------
export type ObligationKind = "sueldo" | "adicional_rodaje" | "gasto_recurrente" | "cuota" | "proveedor";
export type ObligationState = "anulado" | "a_definir" | "pagado" | "vencido" | "parcial" | "pendiente";
export type Frequency = "mensual" | "bimestral" | "trimestral" | "semestral" | "anual";

export interface ObligationView {
  id: string;
  number: number;
  kind: ObligationKind;
  description: string;
  partner_id: string | null;
  vendor_id: string | null;
  project_id: string | null;
  category_id: string;
  currency: Currency;
  amount: string | null;
  estimated: boolean;
  period: string | null;
  due_date: string | null;
  accrual_operation_id: string | null;
  recurring_expense_id: string | null;
  equipment_id: string | null;
  installment_no: number | null;
  shoot_day_id: string | null;
  default_account_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
  partner_name: string | null;
  vendor_name: string | null;
  project_name: string | null;
  category_name: string;
  equipment_name: string | null;
  equipment_installments: number | null;
  paid: string;
  advances: string;
  payments: number;
  last_paid_on: string | null;
  pending: string;
  overpaid: string;
  state: ObligationState;
}

export interface CommitmentSummary {
  kind: ObligationKind | "reintegro" | "prestamo";
  currency: Currency;
  pending: string;
  due_30d: string;
  items: number;
  overdue: number;
}

export interface PartnerDues {
  partner_id: string;
  name: string;
  currency: Currency;
  salaries_due: string;
  salaries_overpaid: string;
  advances_unassigned: string;
  extras_due: string;
  reimbursements_due: string;
  loans_due: string;
  total_due: string;
}

export interface RecurringExpense {
  id: string;
  name: string;
  category_id: string;
  vendor_id: string | null;
  partner_id: string | null;
  currency: Currency;
  amount: string;
  variable: boolean;
  frequency: Frequency;
  start_date: string;
  end_date: string | null;
  default_account_id: string | null;
  notes: string | null;
  active: boolean;
}

export interface EquipmentView {
  id: string;
  name: string;
  partner_id: string | null;
  vendor_id: string | null;
  category_id: string;
  purchase_date: string;
  total_amount: string;
  currency: Currency;
  installments: number;
  notes: string | null;
  partner_name: string | null;
  vendor_name: string | null;
  installments_total: string;
  paid: string;
  pending: string;
  installments_paid: number;
  next_due_date: string | null;
}

export interface ShootDayView {
  id: string;
  project_id: string;
  partner_id: string;
  shoot_date: string;
  end_date: string | null;
  rate: string;
  currency: Currency;
  criterion: "por_jornada" | "por_rodaje" | null;
  status: "pendiente" | "confirmada" | "anulada";
  notes: string | null;
  obligation_id: string | null;
  created_by: string;
  created_at: string;
  void_reason: string | null;
  project_name: string;
  partner_name: string;
  days: number;
  obligation_number: number | null;
  extra_amount: string | null;
  paid: string | null;
  pending: string | null;
  obligation_state: ObligationState | null;
}

export interface ShootConfig {
  beneficiario: string | null;
  importe: string | number | null;
  moneda: Currency;
  criterio: "por_jornada" | "por_rodaje" | null;
}
