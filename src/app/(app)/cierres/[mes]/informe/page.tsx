import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FullReport } from "@/components/report-view";
import { Notice, PageHeader } from "@/components/ui";
import { monthLabel } from "@/lib/commitments";
import { getMemberNames } from "@/lib/data";
import { dateTime } from "@/lib/format";
import { getPeriodReport, isMonth, monthStart } from "@/lib/reports";

export const metadata: Metadata = { title: "Informe del período" };

export default async function ReportPage({ params }: { params: Promise<{ mes: string }> }) {
  const { mes } = await params;
  if (!isMonth(mes)) notFound();
  const [{ report, frozen, closing, error }, names] = await Promise.all([getPeriodReport(mes), getMemberNames()]);
  const title = `Informe de ${monthLabel(monthStart(mes))}`;
  if (!report) {
    return (
      <>
        <PageHeader title={title} />
        <Notice tone="error">{error ?? "No se pudo calcular el informe."}</Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={title}
        subtitle={
          <>
            <Link href={`/cierres/${mes}`} className="hover:text-zinc-100">‹ Cierre</Link> ·{" "}
            {frozen
              ? `Congelado al cerrar (${names[closing?.closed_by ?? ""] ?? "—"}, ${dateTime(closing?.closed_at)})`
              : `Preliminar, calculado ${dateTime(report.generated_at)}`}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        <a href={`/exportar/${mes}/pdf`} className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-200 hover:bg-zinc-800">Descargar PDF</a>
        <a href={`/exportar/${mes}/excel`} className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-200 hover:bg-zinc-800">Descargar Excel</a>
      </div>
      {!frozen ? (
        <div className="mb-4">
          <Notice tone="warn">Preliminar: el mes no está cerrado y los números pueden cambiar.</Notice>
        </div>
      ) : null}
      <FullReport r={report} />
    </>
  );
}
