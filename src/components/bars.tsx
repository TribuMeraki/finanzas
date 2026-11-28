import { money } from "@/lib/format";

export interface BarItem {
  label: string;
  value: number;
  /** Valor opcional que se marca dentro de la barra (por ejemplo, la reserva). */
  marker?: number | null;
}

/**
 * Gráfico de barras simple en CSS (sin librerías): vertical para series
 * mensuales y horizontal para rankings. Los negativos se pintan en rojo.
 */
export function Bars({
  items,
  currency = "ARS",
  markerLabel,
  horizontal = false,
}: {
  items: BarItem[];
  currency?: string;
  markerLabel?: string;
  horizontal?: boolean;
}) {
  if (items.length === 0) return <p className="text-sm text-zinc-500">Sin datos.</p>;
  const max = Math.max(1, ...items.map((i) => Math.abs(i.value)), ...items.map((i) => Math.abs(i.marker ?? 0)));
  const pct = (v: number) => `${Math.min(100, (Math.abs(v) / max) * 100)}%`;
  const hasMarker = items.some((i) => i.marker !== null && i.marker !== undefined);

  if (horizontal) {
    return (
      <ul className="space-y-1.5">
        {items.map((i) => (
          <li key={i.label} className="text-xs">
            <div className="flex justify-between gap-2 text-zinc-400">
              <span className="truncate">{i.label}</span>
              <span className={`shrink-0 tabular-nums ${i.value < 0 ? "text-rose-300" : "text-zinc-200"}`}>{money(i.value, currency)}</span>
            </div>
            <div className="mt-0.5 h-2 rounded-full bg-zinc-800">
              <div className={`h-2 rounded-full ${i.value < 0 ? "bg-rose-500/70" : "bg-emerald-500/70"}`} style={{ width: pct(i.value) }} />
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div>
      <div className="flex h-36 items-end gap-1 overflow-x-auto">
        {items.map((i) => (
          <div key={i.label} className="flex h-full min-w-8 flex-1 flex-col items-center justify-end" title={`${i.label}: ${money(i.value, currency)}${i.marker != null ? ` · ${markerLabel ?? ""} ${money(i.marker, currency)}` : ""}`}>
            <div className={`relative w-full max-w-10 rounded-t ${i.value < 0 ? "bg-rose-500/60" : "bg-emerald-500/60"}`} style={{ height: pct(i.value) }}>
              {i.marker != null && i.value > 0 ? (
                <div className="absolute inset-x-0 bottom-0 rounded-t bg-sky-400/70" style={{ height: `${Math.min(100, (Math.max(0, i.marker) / i.value) * 100)}%` }} />
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1 overflow-x-auto">
        {items.map((i) => (
          <span key={i.label} className="min-w-8 flex-1 truncate text-center text-[10px] capitalize text-zinc-500">{i.label}</span>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-zinc-500">
        <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-500/60" />Caja
        {items.some((i) => i.value < 0) ? <><span className="ml-3 mr-1 inline-block h-2 w-2 rounded-sm bg-rose-500/60" />Negativo</> : null}
        {hasMarker ? <><span className="ml-3 mr-1 inline-block h-2 w-2 rounded-sm bg-sky-400/70" />{markerLabel ?? "Marca"}</> : null}
      </p>
    </div>
  );
}
