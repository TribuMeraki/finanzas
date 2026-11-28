/** Esqueleto que se muestra al instante al cambiar de sección, mientras el servidor arma la página. */
export default function Loading() {
  return (
    <div className="animate-pulse" aria-busy="true" aria-label="Cargando">
      <div className="mb-5">
        <div className="h-7 w-40 rounded-lg bg-zinc-800/80" />
        <div className="mt-2 h-4 w-64 max-w-full rounded bg-zinc-900" />
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-24 rounded-2xl border border-zinc-800/80 bg-zinc-900/60" />
        ))}
      </div>
      <div className="mt-4 rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex items-center justify-between border-b border-zinc-900 py-3 last:border-0">
            <div className="h-4 w-1/2 rounded bg-zinc-800/70" />
            <div className="h-4 w-20 rounded bg-zinc-800/70" />
          </div>
        ))}
      </div>
    </div>
  );
}
