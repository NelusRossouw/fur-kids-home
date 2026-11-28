-- =====================================================================
-- Sitter portal (/sitter/): logins for approved sitters and visit check-ins
-- =====================================================================
-- How sitters get a login: in Supabase > Authentication > Users > Invite
-- user, enter the sitter's email (the one on their application). When they
-- open the invite and set a password, their login is linked to their
-- APPROVED application automatically by email. Sign-ups stay closed.
--
-- What a sitter can see: only bookings you've assigned to them. Address,
-- owner contact, pets, pet photos and vet appear once the booking is PAID
-- (confirmed). Sitters never get direct table access: everything goes
-- through the functions below, which check who is asking.
--
-- Check-ins: time (from the server), the phone's location if allowed, an
-- optional photo and a note. Only on paid bookings, from the day before the
-- start date to the day after the end date.

-- ---------- Link logins to sitter applications ----------
alter table public.sitter_applications
  add column if not exists user_id uuid unique references auth.users (id) on delete set null;

-- ---------- Check-ins ----------
create table if not exists public.checkins (
  id                    uuid primary key default gen_random_uuid(),
  booking_request_id    uuid not null references public.booking_requests (id) on delete cascade,
  sitter_application_id uuid not null references public.sitter_applications (id) on delete cascade,
  lat                   numeric(9,6) check (lat between -90 and 90),
  lon                   numeric(9,6) check (lon between -180 and 180),
  accuracy_m            integer check (accuracy_m >= 0),
  distance_m            integer,          -- from the owner's address, when both are known
  note                  text check (char_length(note) <= 1000),
  photo_path            text check (char_length(photo_path) <= 200),
  notified_at           timestamptz,      -- set when the emails went out
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists checkins_booking_idx on public.checkins (booking_request_id, created_at desc);
create index if not exists checkins_sitter_idx on public.checkins (sitter_application_id);
drop trigger if exists set_updated_at on public.checkins;
create trigger set_updated_at before update on public.checkins
  for each row execute function public.set_updated_at();

alter table public.checkins enable row level security;
revoke all on public.checkins from anon, authenticated;
grant select, update, delete on public.checkins to authenticated;
drop policy if exists "Admins manage check-ins" on public.checkins;
create policy "Admins manage check-ins" on public.checkins
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- The signed-in sitter's approved application id (null for anyone else).
create or replace function private.my_application_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select s.id from public.sitter_applications s
  where s.user_id = (select auth.uid()) and s.status = 'approved';
$$;

-- True when the booking is assigned to the signed-in sitter and confirmed.
create or replace function private.is_my_confirmed_booking(booking uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.booking_requests b
    where b.id = booking
      and b.matched_sitter_application_id = (select private.my_application_id())
      and b.status in ('paid', 'completed'));
$$;

-- For storage policies: folder names are text, so check before casting.
create or replace function private.is_my_confirmed_booking_text(booking text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when booking ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then private.is_my_confirmed_booking(booking::uuid) else false end;
$$;

-- True when a pet photo belongs to a confirmed booking of the signed-in sitter.
create or replace function private.is_my_pet_photo(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.booking_requests b, jsonb_array_elements(b.pets) p
    where b.matched_sitter_application_id = (select private.my_application_id())
      and b.status in ('paid', 'completed')
      and p ->> 'photo_path' = object_name);
$$;

-- Called by the portal after sign-in. Links the login to the approved
-- application with the same email (first time only) and returns the sitter.
create or replace function public.claim_sitter_profile()
returns table (id uuid, full_name text, public_name text, photo_path text)
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  mail text;
begin
  if uid is null then return; end if;
  if not exists (select 1 from public.sitter_applications s where s.user_id = uid) then
    select lower(u.email) into mail from auth.users u where u.id = uid and u.email_confirmed_at is not null;
    if mail is not null then
      update public.sitter_applications s set user_id = uid
      where s.id = (select s2.id from public.sitter_applications s2
                    where lower(s2.email) = mail and s2.status = 'approved' and s2.user_id is null
                    order by s2.created_at desc limit 1);
    end if;
  end if;
  return query
    select s.id, s.full_name, s.public_name, s.photo_path
    from public.sitter_applications s where s.user_id = uid and s.status = 'approved';
end $$;

-- The signed-in sitter's bookings. Private details only once confirmed.
create or replace function public.my_sittings()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
      'id', b.id, 'status', b.status, 'service_code', b.service_code,
      'suburb_slug', b.suburb_slug, 'area_other', b.area_other,
      'start_date', b.start_date, 'end_date', b.end_date,
      'pet_types', b.pet_types, 'pet_count', b.pet_count,
      'confirmed', b.status in ('paid', 'completed'),
      'sitter_payout', b.sitter_payout)
    || case when b.status in ('paid', 'completed') then jsonb_build_object(
      'owner_first_name', split_part(b.full_name, ' ', 1), 'owner_phone', b.phone,
      'whatsapp_ok', b.whatsapp_ok,
      'street_address', b.street_address, 'address_lat', b.address_lat, 'address_lon', b.address_lon,
      'pets', b.pets, 'pet_details', b.pet_details, 'notes', b.notes,
      'vet_name', b.vet_name, 'vet_phone', b.vet_phone, 'vet_address', b.vet_address,
      'checkins', coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'created_at', c.created_at, 'note', c.note, 'photo_path', c.photo_path,
          'distance_m', c.distance_m) order by c.created_at desc)
        from public.checkins c where c.booking_request_id = b.id), '[]'::jsonb))
      else '{}'::jsonb end
  from public.booking_requests b
  where b.matched_sitter_application_id = (select private.my_application_id())
    and b.status in ('matched', 'quoted', 'paid', 'completed')
  order by b.start_date;
$$;

-- The only way a sitter adds a check-in. Returns the new check-in's id.
create or replace function public.sitter_check_in(
  p_booking uuid, p_lat numeric default null, p_lon numeric default null,
  p_accuracy integer default null, p_note text default null, p_photo_path text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_application_id();
  b public.booking_requests;
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  dist integer;
  new_id uuid;
begin
  if me is null then raise exception 'Only approved sitters can check in'; end if;
  select * into b from public.booking_requests where id = p_booking;
  if not found or b.matched_sitter_application_id is distinct from me then
    raise exception 'This booking is not assigned to you';
  end if;
  if b.status <> 'paid' then raise exception 'Check-ins open once the booking is confirmed'; end if;
  if today < b.start_date - 1 or today > b.end_date + 1 then
    raise exception 'Check-ins are only open from the day before to the day after the booking';
  end if;
  if p_photo_path is not null and p_photo_path not like 'checkins/' || p_booking::text || '/%' then
    raise exception 'Invalid photo';
  end if;
  if (p_lat is null) <> (p_lon is null) then raise exception 'Invalid location'; end if;
  if p_lat is not null and b.address_lat is not null then
    -- Straight-line (haversine) distance in metres
    dist := round(2 * 6371000 * asin(sqrt(
      power(sin(radians(b.address_lat - p_lat) / 2), 2) +
      cos(radians(p_lat)) * cos(radians(b.address_lat)) * power(sin(radians(b.address_lon - p_lon) / 2), 2))));
  end if;
  insert into public.checkins (booking_request_id, sitter_application_id, lat, lon, accuracy_m, distance_m, note, photo_path)
  values (p_booking, me, round(p_lat, 6), round(p_lon, 6), p_accuracy, dist,
          nullif(left(trim(coalesce(p_note, '')), 1000), ''), p_photo_path)
  returning id into new_id;
  return new_id;
end $$;

revoke execute on function public.claim_sitter_profile(), public.my_sittings(),
  public.sitter_check_in(uuid, numeric, numeric, integer, text, text) from public, anon;
grant execute on function public.claim_sitter_profile(), public.my_sittings(),
  public.sitter_check_in(uuid, numeric, numeric, integer, text, text) to authenticated;
revoke execute on function private.my_application_id(), private.is_my_confirmed_booking(uuid),
  private.is_my_confirmed_booking_text(text), private.is_my_pet_photo(text) from public, anon;
grant execute on function private.my_application_id(), private.is_my_confirmed_booking(uuid),
  private.is_my_confirmed_booking_text(text), private.is_my_pet_photo(text) to authenticated;

-- ---------- Storage ----------
-- Check-in photos go in the existing private visit-photos bucket.
update storage.buckets set file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','image/heif']
where id = 'visit-photos';

drop policy if exists "Sitters upload check-in photos" on storage.objects;
create policy "Sitters upload check-in photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = 'checkins'
              and private.is_my_confirmed_booking_text((storage.foldername(name))[2]));
drop policy if exists "Sitters view their check-in photos" on storage.objects;
create policy "Sitters view their check-in photos" on storage.objects
  for select to authenticated
  using (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = 'checkins'
         and private.is_my_confirmed_booking_text((storage.foldername(name))[2]));
drop policy if exists "Sitters view pet photos of their bookings" on storage.objects;
create policy "Sitters view pet photos of their bookings" on storage.objects
  for select to authenticated
  using (bucket_id = 'pet-photos' and private.is_my_pet_photo(name));
drop policy if exists "Admins read check-in photos" on storage.objects;
create policy "Admins read check-in photos" on storage.objects
  for select to authenticated
  using (bucket_id = 'visit-photos' and (select private.is_admin()));
