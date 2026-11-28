import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { getProjectMasterData } from "@/lib/data";
import { ProjectForm } from "../project-form";

export const metadata: Metadata = { title: "Nuevo proyecto" };

export default async function NewProjectPage() {
  const { clients } = await getProjectMasterData();
  return (
    <>
      <PageHeader
        title="Nuevo proyecto"
        subtitle={
          <Link href="/proyectos" className="hover:text-zinc-100">
            ‹ Proyectos
          </Link>
        }
      />
      <Card className="p-4 md:p-6">
        <ProjectForm clients={clients.filter((c) => c.active).map((c) => c.name)} />
      </Card>
    </>
  );
}
