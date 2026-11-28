"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,application/pdf";
const MAX = 10 * 1024 * 1024;

export function AttachmentUpload({ operationId }: { operationId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    if (file.size > MAX) return setError("El archivo supera los 10 MB.");
    setBusy(true);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const safe = file.name.normalize("NFKD").replace(/[^\w.-]+/g, "_").slice(-80);
    const path = `${operationId}/${crypto.randomUUID()}-${safe}`;
    const { error: upErr } = await supabase.storage.from("comprobantes").upload(path, file, { contentType: file.type });
    if (upErr) {
      setBusy(false);
      return setError("No se pudo subir el archivo.");
    }
    const { error: dbErr } = await supabase.from("attachments").insert({
      operation_id: operationId,
      storage_path: path,
      file_name: file.name,
      mime_type: file.type || null,
      size_bytes: file.size,
      uploaded_by: user?.id,
    });
    setBusy(false);
    if (dbErr) return setError("El archivo se subió pero no se pudo registrar.");
    router.refresh();
  }

  return (
    <div>
      <label className="flex h-12 cursor-pointer items-center justify-center rounded-xl border border-dashed border-zinc-700 text-sm text-zinc-300 hover:bg-zinc-800/50 md:h-10">
        {busy ? "Subiendo…" : "Adjuntar comprobante (foto o PDF)"}
        <input
          type="file"
          accept={ACCEPT}
          capture="environment"
          className="hidden"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = "";
          }}
        />
      </label>
      {error ? <p className="mt-2 text-sm text-rose-300">{error}</p> : null}
    </div>
  );
}
