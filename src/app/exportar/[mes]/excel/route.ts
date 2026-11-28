import { NextResponse } from "next/server";
import { getMemberNames, getSession } from "@/lib/data";
import { exportMeta, reportToExcel } from "@/lib/export-files";
import { getPeriodReport, isMonth } from "@/lib/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ mes: string }> }) {
  const { mes } = await params;
  if (!isMonth(mes)) return NextResponse.json({ error: "Mes inválido" }, { status: 400 });
  const { member } = await getSession();
  if (!member?.active) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  const [{ report, frozen, closing, error }, names] = await Promise.all([getPeriodReport(mes), getMemberNames()]);
  if (!report) return NextResponse.json({ error: error ?? "No se pudo calcular el informe" }, { status: 400 });
  const buf = await reportToExcel(report, exportMeta(report, frozen, closing?.closed_at, names[closing?.closed_by ?? ""]));
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="meraki-informe-${mes}${frozen ? "" : "-preliminar"}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
