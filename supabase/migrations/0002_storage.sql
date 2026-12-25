-- Private media bucket (Supabase only).
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 52428800)
on conflict (id) do nothing;

create policy media_members on storage.objects for all to authenticated
using (bucket_id = 'media' and public.is_member())
with check (bucket_id = 'media' and public.is_member());
