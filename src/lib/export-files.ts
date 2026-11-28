import ExcelJS from "exceljs";
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { monthLabel } from "./commitments";
import { cellText, reportTables, type Cell } from "./export";
import type { PeriodReport } from "./reports";

export interface ExportMeta {
  title: string;
  status: string; // "Cerrado el ..." o "Preliminar"
  generated: string;
}

export function exportMeta(r: PeriodReport, frozen: boolean, closedAt: string | null | undefined, who: string | undefined): ExportMeta {
  const df = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Argentina/Buenos_Aires" });
  const fmt = { format: (d: Date) => `${df.format(d).replace(",", "")} h` };
  return {
    title: `Meraki · Informe de ${monthLabel(r.period)}`,
    status: frozen
      ? `Período cerrado${closedAt ? ` el ${fmt.format(new Date(closedAt))}` : ""}${who ? ` por ${who}` : ""}. Informe congelado al cierre.`
      : "PRELIMINAR: el período no está cerrado y los números pueden cambiar.",
    generated: `Generado el ${fmt.format(new Date())}. Cálculos determinísticos sobre el libro mayor de Meraki Finanzas (control interno, no contabilidad fiscal).`,
  };
}

// ---------------------------------------------------------------------
// Excel: una hoja de resumen con todas las tablas y una hoja por tabla.
// ---------------------------------------------------------------------
function excelValue(c: Cell): string | number | Date | null {
  if (c === null || c === undefined) return null;
  if (typeof c === "string" || typeof c === "number") return c;
  if ("money" in c) return c.money;
  return c.date ? new Date(`${c.date.slice(0, 10)}T00:00:00Z`) : null;
}

export async function reportToExcel(r: PeriodReport, meta: ExportMeta): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Meraki Finanzas";
  wb.created = new Date();
  const tables = reportTables(r);

  const sheetName = (s: string, used: Set<string>) => {
    let n = s.replace(/[\\/?*[\]:]/g, "").slice(0, 31);
    let i = 2;
    while (used.has(n)) n = `${n.slice(0, 28)} ${i++}`;
    used.add(n);
    return n;
  };
  const used = new Set<string>();

  const writeTable = (ws: ExcelJS.Worksheet, startRow: number, t: (typeof tables)[number]): number => {
    let row = startRow;
    ws.getCell(row, 1).value = t.title;
    ws.getCell(row, 1).font = { bold: true, size: 12 };
    row++;
    if (t.note) {
      ws.getCell(row, 1).value = t.note;
      ws.getCell(row, 1).font = { italic: true, color: { argb: "FF666666" } };
      row++;
    }
    t.headers.forEach((h, i) => {
      const c = ws.getCell(row, i + 1);
      c.value = h;
      c.font = { bold: true };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };
    });
    row++;
    if (t.rows.length === 0) {
      ws.getCell(row, 1).value = "Sin datos";
      ws.getCell(row, 1).font = { color: { argb: "FF888888" } };
      row++;
    }
    for (const r of t.rows) {
      r.forEach((c, i) => {
        const cell = ws.getCell(row, i + 1);
        cell.value = excelValue(c);
        if (c && typeof c === "object" && "money" in c) cell.numFmt = "#,##0.00;[Red]-#,##0.00";
        if (c && typeof c === "object" && "date" in c) cell.numFmt = "dd/mm/yyyy";
      });
      row++;
    }
    return row + 1;
  };

  const summary = wb.addWorksheet(sheetName("Informe", used));
  summary.getCell(1, 1).value = meta.title;
  summary.getCell(1, 1).font = { bold: true, size: 14 };
  summary.getCell(2, 1).value = meta.status;
  summary.getCell(3, 1).value = meta.generated;
  summary.getCell(3, 1).font = { color: { argb: "FF666666" } };
  let row = 5;
  for (const t of tables) row = writeTable(summary, row, t);
  summary.columns.forEach((col, i) => (col.width = i === 0 ? 34 : 18));

  for (const t of tables) {
    const ws = wb.addWorksheet(sheetName(t.title, used));
    writeTable(ws, 1, t);
    ws.columns.forEach((col, i) => {
      const max = Math.max(t.headers[i]?.length ?? 8, ...t.rows.map((r) => cellText(r[i] ?? null).length));
      col.width = Math.min(Math.max(max + 2, 10), 48);
    });
    ws.views = [{ state: "frozen", ySplit: t.note ? 3 : 2 }];
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

// ---------------------------------------------------------------------
// PDF (A4 apaisado, Helvetica). Tablas con encabezado repetido por página.
// ---------------------------------------------------------------------
/** Helvetica estándar usa WinAnsi: normalizamos lo que no puede dibujar. */
function safe(s: string): string {
  return s
    .replace(/[   ]/g, " ")
    .replace(/[−–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7e¡-ÿ]/g, "?");
}

function fit(text: string, font: PDFFont, size: number, width: number): string {
  let s = safe(text);
  if (font.widthOfTextAtSize(s, size) <= width) return s;
  while (s.length > 1 && font.widthOfTextAtSize(`${s}...`, size) > width) s = s.slice(0, -1);
  return `${s}...`;
}

export async function reportToPdf(r: PeriodReport, meta: ExportMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(meta.title);
  doc.setProducer("Meraki Finanzas");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 842;
  const H = 595;
  const M = 36;
  const SIZE = 7.5;
  const LINE = 11;
  const ink = rgb(0.1, 0.1, 0.12);
  const grey = rgb(0.42, 0.42, 0.45);
  const rule = rgb(0.85, 0.85, 0.87);

  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;
  const pages: PDFPage[] = [page];
  const newPage = () => {
    page = doc.addPage([W, H]);
    pages.push(page);
    y = H - M;
  };
  const ensure = (h: number) => {
    if (y - h < M + 14) newPage();
  };
  const text = (s: string, x: number, size = SIZE, f = font, color = ink) => page.drawText(safe(s), { x, y, size, font: f, color });

  // Encabezado
  text(meta.title, M, 15, bold);
  y -= 18;
  text(meta.status, M, 9, bold, meta.status.startsWith("PRELIMINAR") ? rgb(0.7, 0.35, 0) : rgb(0.1, 0.45, 0.25));
  y -= 12;
  text(meta.generated, M, 7.5, font, grey);
  y -= 18;

  for (const t of reportTables(r)) {
    const n = t.headers.length;
    const texts = t.rows.map((row) => row.map((c) => cellText(c)));
    // Ancho por columna según el contenido, escalado al ancho útil.
    const natural = t.headers.map((h, i) =>
      Math.min(Math.max(bold.widthOfTextAtSize(safe(h), SIZE), ...texts.map((row) => font.widthOfTextAtSize(safe(row[i] ?? ""), SIZE))) + 10, 260),
    );
    const total = natural.reduce((a, b) => a + b, 0);
    const avail = W - 2 * M;
    const widths = natural.map((w) => (total > avail ? (w * avail) / total : w));
    const xs = widths.reduce<number[]>((acc, _w, i) => [...acc, i === 0 ? M : acc[i - 1] + widths[i - 1]], []);
    const numeric = new Set(t.numeric ?? []);

    const drawHeader = () => {
      t.headers.forEach((h, i) => {
        const s = fit(h, bold, SIZE, widths[i] - 6);
        const x = numeric.has(i) ? xs[i] + widths[i] - 4 - bold.widthOfTextAtSize(s, SIZE) : xs[i];
        page.drawText(s, { x, y, size: SIZE, font: bold, color: grey });
      });
      y -= 4;
      page.drawLine({ start: { x: M, y }, end: { x: M + widths.reduce((a, b) => a + b, 0), y }, thickness: 0.5, color: rule });
      y -= LINE - 3;
    };

    ensure(16 + (t.note ? LINE : 0) + 2 * LINE);
    text(t.title, M, 10, bold);
    y -= 13;
    if (t.note) {
      text(fit(t.note, font, 7, avail), M, 7, font, grey);
      y -= 11;
    }
    drawHeader();
    if (texts.length === 0) {
      text("Sin datos.", M, SIZE, font, grey);
      y -= LINE;
    }
    for (const row of texts) {
      if (y - LINE < M + 14) {
        newPage();
        text(`${t.title} (continuación)`, M, 9, bold);
        y -= 12;
        drawHeader();
      }
      for (let i = 0; i < n; i++) {
        const s = fit(row[i] ?? "", font, SIZE, widths[i] - 6);
        const x = numeric.has(i) ? xs[i] + widths[i] - 4 - font.widthOfTextAtSize(s, SIZE) : xs[i];
        page.drawText(s, { x, y, size: SIZE, font, color: ink });
      }
      y -= LINE;
    }
    y -= 12;
  }

  pages.forEach((p, i) => {
    p.drawText(safe(`${meta.title} · página ${i + 1} de ${pages.length}`), { x: M, y: 18, size: 7, font, color: grey });
  });
  return doc.save();
}
