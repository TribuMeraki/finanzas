import { redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "./supabase/server";
import type { Account, Category, Client, Member, Partner, Project, Vendor } from "./types";

/** Sesión + miembro actual. Redirige a /login si no hay sesión válida. */
export const getSession = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: member } = await supabase.from("members").select("*").eq("user_id", user.id).maybeSingle();
  return { supabase, user, member: (member as Member | null) ?? null };
});

export const getMasterData = cache(async () => {
  const { supabase } = await getSession();
  const [partners, accounts, categories] = await Promise.all([
    supabase.from("partners").select("*").order("name"),
    supabase.from("accounts").select("*").order("name"),
    supabase.from("categories").select("*").order("name"),
  ]);
  return {
    partners: (partners.data ?? []) as Partner[],
    accounts: (accounts.data ?? []) as Account[],
    categories: (categories.data ?? []) as Category[],
  };
});

export async function getPermissions() {
  const { supabase, member } = await getSession();
  const { data } = await supabase.from("settings").select("value").eq("key", "permisos").maybeSingle();
  const perms = (data?.value ?? {}) as Record<string, boolean>;
  const isAdmin = member?.role === "admin";
  return {
    isAdmin,
    can: (perm: string) => isAdmin || perms[perm] === true,
    raw: perms,
  };
}

export async function getStartDate(): Promise<string> {
  const { supabase } = await getSession();
  const { data } = await supabase.from("settings").select("value").eq("key", "fecha_inicio").maybeSingle();
  return (data?.value as string | undefined) ?? "2027-01-01";
}

/** Mapa id -> email de miembros, para mostrar quién registró cada cosa. */
export async function getMemberNames(): Promise<Record<string, string>> {
  const { supabase } = await getSession();
  const { data } = await supabase.from("members").select("user_id, email, partner_id, partners(name)");
  const out: Record<string, string> = {};
  for (const m of (data ?? []) as unknown as { user_id: string; email: string; partners: { name: string } | null }[]) {
    out[m.user_id] = m.partners?.name ?? m.email;
  }
  return out;
}

/** Clientes, proveedores y proyectos abiertos (para selects y sugerencias). */
export const getProjectMasterData = cache(async () => {
  const { supabase } = await getSession();
  const [clients, vendors, projects] = await Promise.all([
    supabase.from("clients").select("*").order("name"),
    supabase.from("vendors").select("*").order("name"),
    supabase.from("projects").select("id, number, name, currency, status, client_id, payment_terms").order("number", { ascending: false }),
  ]);
  return {
    clients: (clients.data ?? []) as Client[],
    vendors: (vendors.data ?? []) as Vendor[],
    projects: (projects.data ?? []) as Pick<Project, "id" | "number" | "name" | "currency" | "status" | "client_id" | "payment_terms">[],
  };
});
