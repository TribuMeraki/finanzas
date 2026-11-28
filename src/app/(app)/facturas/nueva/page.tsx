import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { todayAR } from "@/lib/format";
import { getInvoiceFormData } from "@/lib/invoice-options";
import { InvoiceForm } from "../invoice-form";

export const metadata: Metadata = { title: "Nueva factura" };

export default async function NewInvoicePage() {
  const form = await getInvoiceFormData();
  return (
    <>
      <PageHeader
        title="Emití una factura"
        subtitle={
          <Link href="/facturas" className="hover:text-zinc-100">
            ‹ Facturas
          </Link>
        }
      />
      <Card className="p-4 md:p-6">
        {form.options.length === 0 ? (
          <EmptyState action={<ButtonLink href="/proyectos/nuevo">Crear proyecto</ButtonLink>}>
            Cada factura pertenece a un proyecto. Primero creá el proyecto.
          </EmptyState>
        ) : form.issuers.length === 0 ? (
          <p className="text-sm text-zinc-400">Tu usuario no está vinculado a un socio. Pedile a un administrador que lo vincule en Configuración.</p>
        ) : (
          <InvoiceForm projects={form.options} partners={form.issuers} defaultPartnerId={form.defaultPartnerId} today={todayAR()} minDate={form.minDate} />
        )}
      </Card>
    </>
  );
}
