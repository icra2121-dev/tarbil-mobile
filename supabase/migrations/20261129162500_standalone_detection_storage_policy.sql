drop policy if exists "standalone detection users upload own photos" on storage.objects;

create policy "standalone detection users upload own photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'task-evidence'
    and (storage.foldername(name))[1] = 'standalone-detection'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.role in ('admin', 'inspector')
        and p.is_active is true
        and coalesce(p.status, 'active') <> 'passive'
    )
  );
