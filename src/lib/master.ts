import type { SupabaseClient } from "@supabase/supabase-js";

/** Busca un cliente o proveedor por nombre (sin distinguir mayúsculas) y lo crea si no existe. */
export async function findOrCreateByName(
  supabase: SupabaseClient,
  table: "clients" | "vendors",
  rawName: string,
): Promise<{ id: string | null; error?: string }> {
  const name = rawName.trim().replace(/\s+/g, " ");
  if (name.length < 2) return { id: null, error: "El nombre es demasiado corto." };
  const pattern = name.replace(/[\\%_]/g, (c) => `\\${c}`);
  const { data: found } = await supabase.from(table).select("id").ilike("name", pattern).limit(1).maybeSingle();
  if (found) return { id: found.id as string };
  const { data, error } = await supabase.from(table).insert({ name }).select("id").single();
  if (error) return { id: null, error: error.message };
  return { id: data.id as string };
}

export function friendly(message: string): string {
  // Los mensajes de las funciones SQL ya están en español; limpiamos prefijos técnicos.
  return message.replace(/^.*?ERROR:\s*/, "").replace(/^Acceso denegado: /, "No tenés permiso: ");
}
