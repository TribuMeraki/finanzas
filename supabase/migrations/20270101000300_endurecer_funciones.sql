-- Endurecimiento según el asesor de seguridad de Supabase:
-- las funciones de trigger no deben poder llamarse por la API.
alter function public.protect_append_only() set search_path = public;

revoke execute on function
  public.audit_row(),
  public.ensure_ledger_for_account(),
  public.ensure_ledger_for_category(),
  public.ensure_ledger_for_partner(),
  public.validate_operation(),
  public.protect_operation(),
  public.protect_append_only(),
  public.check_entry_balanced()
from public, anon, authenticated;
