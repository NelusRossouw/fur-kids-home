-- =====================================================================
-- Booking form: address, pet list with photos, emergency vet.
-- Sitter application: home address, travel distance, profile photo and
-- website consent.
-- =====================================================================
-- Private data (POPIA): addresses, vet details and pet photos are readable
-- by admins only. The website can only INSERT them. Photos live in private
-- storage buckets: visitors can upload but never list or read them, except
-- a sitter's profile photo once they are approved AND shown on the website.
-- Never store alarm or gate codes.

-- ---------- Booking requests ----------
alter table public.booking_requests
  add column if not exists street_address text check (char_length(street_address) <= 200),
  add column if not exists address_lat    numeric(9,6) check (address_lat between -90 and 90),
  add column if not exists address_lon    numeric(9,6) check (address_lon between -180 and 180),
  -- [{ "name": "Bella", "type": "dog", "age": "4 years", "photo_path": "requests/<uuid>/pet-1.jpg" }]
  add column if not exists pets           jsonb not null default '[]'::jsonb
                                          check (jsonb_typeof(pets) = 'array' and jsonb_array_length(pets) <= 20
                                                 and pg_column_size(pets) <= 8000),
  add column if not exists vet_name       text check (char_length(vet_name) <= 120),
  add column if not exists vet_phone      text check (char_length(vet_phone) <= 20),
  add column if not exists vet_address    text check (char_length(vet_address) <= 200);

grant insert (street_address, address_lat, address_lon, pets, vet_name, vet_phone, vet_address)
  on public.booking_requests to anon, authenticated;

-- ---------- Sitter applications ----------
alter table public.sitter_applications
  add column if not exists photo_path      text check (char_length(photo_path) <= 200),
  add column if not exists website_consent boolean not null default false,
  -- Private: used only to suggest sitters near a booking. Never public.
  add column if not exists street_address  text check (char_length(street_address) <= 200),
  add column if not exists address_lat     numeric(9,6) check (address_lat between -90 and 90),
  add column if not exists address_lon     numeric(9,6) check (address_lon between -180 and 180),
  add column if not exists travel_km       smallint check (travel_km between 1 and 100);

grant insert (photo_path, website_consent, street_address, address_lat, address_lon, travel_km)
  on public.sitter_applications to anon, authenticated;

-- Public sitter list now includes the photo path (approved + shown sitters only).
drop function if exists public.public_sitters();
create function public.public_sitters()
returns table (
  public_name        text,
  blurb              text,
  photo_path         text,
  home_suburb_slug   text,
  suburbs_covered    text[],
  services_offered   text[],
  pet_types          text[],
  has_transport      boolean,
  id_checked         boolean,
  references_checked boolean,
  interviewed        boolean,
  criminal_checked   boolean
)
language sql stable security definer set search_path = '' as $$
  select
    coalesce(s.public_name, split_part(s.full_name, ' ', 1)),
    s.public_blurb,
    s.photo_path,
    s.home_suburb_slug,
    s.suburbs_covered,
    s.services_offered,
    s.pet_types,
    s.has_transport,
    s.id_checked_at is not null,
    s.references_checked_at is not null,
    s.interviewed_at is not null,
    s.criminal_check_at is not null
  from public.sitter_applications s
  where s.status = 'approved' and s.show_on_site
  order by s.created_at;
$$;
revoke execute on function public.public_sitters() from public;
grant execute on function public.public_sitters() to anon, authenticated;

-- True only for the photo of an approved sitter who is shown on the website.
create or replace function public.sitter_photo_is_public(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sitter_applications s
    where s.photo_path = object_name and s.status = 'approved' and s.show_on_site
  );
$$;
revoke execute on function public.sitter_photo_is_public(text) from public;
grant execute on function public.sitter_photo_is_public(text) to anon, authenticated;

-- ---------- Storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('pet-photos',    'pet-photos',    false, 5242880, array['image/jpeg','image/png','image/webp','image/heic','image/heif']),
  ('sitter-photos', 'sitter-photos', false, 5242880, array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Website: upload only, into a fresh folder, never overwrite, list or read.
create policy "Website uploads pet photos" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'pet-photos' and (storage.foldername(name))[1] = 'requests');
create policy "Website uploads sitter photos" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'sitter-photos' and (storage.foldername(name))[1] = 'applications');

-- Anyone may view the photo of an approved sitter shown on the website.
create policy "Public sitter photos are viewable" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'sitter-photos' and public.sitter_photo_is_public(name));

-- Admins can view and remove all pet and sitter photos.
create policy "Admins read pet and sitter photos" on storage.objects
  for select to authenticated
  using (bucket_id in ('pet-photos', 'sitter-photos') and (select private.is_admin()));
create policy "Admins delete pet and sitter photos" on storage.objects
  for delete to authenticated
  using (bucket_id in ('pet-photos', 'sitter-photos') and (select private.is_admin()));
