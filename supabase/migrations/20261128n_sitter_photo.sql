-- =====================================================================
-- Change a sitter's profile photo (sitter portal and admin)
-- =====================================================================
-- Before this, the sitter's photo could only be added on the application
-- form. Now:
--   * Sitter portal: "Change photo" under the sitter's name. The sitter
--     takes or picks a new photo, it's shrunk on the phone and uploaded to
--     sitter-photos/sitters/<their application id>/..., then
--     set_my_sitter_photo() points their record at it. Their old photo is
--     deleted when it was one they uploaded in the portal.
--   * Admin: "Change photo" on the sitter's record. Admins could already
--     read and delete sitter photos; now they can upload them too.
-- The new photo shows straight away on the Our sitters page (if the sitter
-- is shown there) and in the owner portal of owners with a paid booking.
-- Run after 20261128c_booking_details_and_photos.sql and
-- 20261128d_sitter_portal.sql. Safe to run more than once.

-- True when the object is in the signed-in sitter's own photo folder.
create or replace function private.is_my_sitter_photo_folder(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.my_application_id()) is not null
     and (storage.foldername(object_name))[1] = 'sitters'
     and (storage.foldername(object_name))[2] = (select private.my_application_id())::text;
$$;

-- True when the object is the signed-in sitter's current photo, or in their folder.
create or replace function private.is_my_sitter_photo(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_my_sitter_photo_folder(object_name)
      or exists (select 1 from public.sitter_applications s
                 where s.user_id = (select auth.uid()) and s.status = 'approved'
                   and s.photo_path = object_name);
$$;

-- The only way a sitter changes their photo. p_path must be a photo they
-- just uploaded into their own folder. Returns the old photo's path.
create or replace function public.set_my_sitter_photo(p_path text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_application_id();
  old text;
begin
  if me is null then raise exception 'Only approved sitters can change their photo'; end if;
  if p_path is null or char_length(p_path) > 200
     or (storage.foldername(p_path))[1] is distinct from 'sitters'
     or (storage.foldername(p_path))[2] is distinct from me::text then
    raise exception 'Please upload the photo again';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'sitter-photos' and o.name = p_path) then
    raise exception 'The photo did not upload. Please try again';
  end if;
  select s.photo_path into old from public.sitter_applications s where s.id = me;
  update public.sitter_applications set photo_path = p_path where id = me;
  return old;
end $$;

revoke execute on function public.set_my_sitter_photo(text) from public, anon;
grant execute on function public.set_my_sitter_photo(text) to authenticated;
revoke execute on function private.is_my_sitter_photo_folder(text), private.is_my_sitter_photo(text) from public, anon;
grant execute on function private.is_my_sitter_photo_folder(text), private.is_my_sitter_photo(text) to authenticated;

-- ---------- Storage (private sitter-photos bucket) ----------
drop policy if exists "Sitters upload their own photo" on storage.objects;
create policy "Sitters upload their own photo" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'sitter-photos' and private.is_my_sitter_photo_folder(name));
drop policy if exists "Sitters view their own photo" on storage.objects;
create policy "Sitters view their own photo" on storage.objects
  for select to authenticated
  using (bucket_id = 'sitter-photos' and private.is_my_sitter_photo(name));
-- Only photos in their own folder, so a sitter can tidy up an old portal photo.
drop policy if exists "Sitters delete their old photos" on storage.objects;
create policy "Sitters delete their old photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'sitter-photos' and private.is_my_sitter_photo_folder(name)
         and not exists (select 1 from public.sitter_applications s where s.photo_path = name));
drop policy if exists "Admins upload sitter photos" on storage.objects;
create policy "Admins upload sitter photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'sitter-photos' and (select private.is_admin()));
