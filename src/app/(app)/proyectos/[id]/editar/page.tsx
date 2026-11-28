import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getProjectMasterData, getSession } from "@/lib/data";
import type { Project } from "@/lib/types";
import { ProjectForm } from "../../project-form";

export const metadata: Metadata = { title: "Editar proyecto" };

export default async function EditProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase } = await getSession();
  const [{ data }, { clients }, budgets, invoices] = await Promise.all([
    supabase.from("projects").select("*").eq("id", id).maybeSingle(),
    getProjectMasterData(),
    supabase.from("budgets").select("id", { count: "exact", head: true }).eq("project_id", id),
    supabase.from("invoices").select("id", { count: "exact", head: true }).eq("project_id", id),
  ]);
  if (!data) notFound();
  const project = data as Project;
  const client = clients.find((c) => c.id === project.client_id);

  return (
    <>
      <PageHeader
        title="Editar proyecto"
        subtitle={
          <Link href={`/proyectos/${id}`} className="hover:text-zinc-100">
            ‹ {project.name}
          </Link>
        }
      />
      <Card className="p-4 md:p-6">
        <ProjectForm
          project={project}
          clientName={client?.name}
          clients={clients.filter((c) => c.active).map((c) => c.name)}
          hasMovements={(budgets.count ?? 0) + (invoices.count ?? 0) > 0}
        />
      </Card>
    </>
  );
}
