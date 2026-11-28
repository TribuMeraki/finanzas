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
