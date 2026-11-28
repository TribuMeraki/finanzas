-- Bucket privado para comprobantes. Ruta: <operation_id>/<archivo>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do nothing;

create policy "comprobantes: lectura miembros" on storage.objects
  for select to authenticated using (bucket_id = 'comprobantes' and public.is_member());

create policy "comprobantes: carga miembros" on storage.objects
  for insert to authenticated with check (bucket_id = 'comprobantes' and public.is_member());

create policy "comprobantes: borrado admin" on storage.objects
  for delete to authenticated using (bucket_id = 'comprobantes' and public.is_admin());
