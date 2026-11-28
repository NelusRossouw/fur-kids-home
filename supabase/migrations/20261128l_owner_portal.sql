-- =====================================================================
-- Owner portal (/my/): logins for pet owners, their bookings, their
-- sitter's details and live check-ins
-- =====================================================================
-- How owners get a login: in Supabase > Authentication > Users > Invite
-- user, enter the owner's email (the one on their customer record). When
-- they open the invite and set a password, their login is linked to their
-- customer record automatically by email. Sign-ups stay closed.
--
-- What an owner can see: only their own bookings (every booking linked to
-- their customer record). The sitter's name, phone, photo and checks, and
-- the check-ins (time, note, photo, distance from the house), show once the
-- booking is PAID or completed, the same moment the sitter gets the address.
-- Owners never get direct table access: everything goes through the
-- functions below, which check who is asking. They never see the sitter's
-- payout, the sitter's address or location points, or admin notes.
-- Safe to run more than once. Afterwards, run run-in-supabase-audit-trail.sql
-- again so the history shows "owner" for changes owners make.

-- ---------- Link logins to customer records ----------
alter table public.customers
  add column if not exists user_id uuid unique references auth.users (id) on delete set null,
  add column if not exists portal_linked_at timestamptz;

-- The signed-in owner's customer id (null for anyone else).
create or replace function private.my_customer_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select c.id from public.customers c where c.user_id = (select auth.uid());
$$;

-- True when the booking belongs to the signed-in owner and is paid or completed.
create or replace function private.is_my_paid_booking_text(booking text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when booking ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then exists (
    select 1 from public.booking_requests b
    where b.id = booking::uuid
      and b.customer_id = (select private.my_customer_id())
      and b.status in ('paid', 'completed')) else false end;
$$;

-- True when a pet photo is on one of the signed-in owner's own bookings.
create or replace function private.is_my_own_pet_photo(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.booking_requests b, jsonb_array_elements(case when jsonb_typeof(b.pets) = 'array' then b.pets else '[]'::jsonb end) p
    where b.customer_id = (select private.my_customer_id())
      and p ->> 'photo_path' = object_name);
$$;

-- True when a sitter photo belongs to the sitter on one of the owner's paid bookings.
create or replace function private.is_my_sitters_photo(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.booking_requests b
    join public.sitter_applications s on s.id = b.matched_sitter_application_id
    where b.customer_id = (select private.my_customer_id())
      and b.status in ('paid', 'completed')
      and s.photo_path = object_name);
$$;

-- Called by the portal after sign-in. Links the login to the customer with
-- the same (confirmed) email, first time only, and returns the customer.
create or replace function public.claim_customer_profile()
returns table (id uuid, full_name text)
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  mail text;
begin
  if uid is null then return; end if;
  if not exists (select 1 from public.customers c where c.user_id = uid) then
    select lower(u.email) into mail from auth.users u where u.id = uid and u.email_confirmed_at is not null;
    if mail is not null then
      update public.customers c set user_id = uid, portal_linked_at = now()
      where c.email = mail and c.user_id is null;
    end if;
  end if;
  return query select c.id, c.full_name from public.customers c where c.user_id = uid;
end $$;

-- The signed-in owner's bookings, newest first. The sitter and the
-- check-ins only once the booking is paid or completed.
create or replace function public.my_bookings()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
      'id', b.id, 'status', b.status, 'service_code', b.service_code,
      'suburb_slug', b.suburb_slug, 'area_other', b.area_other,
      'start_date', b.start_date, 'end_date', b.end_date,
      'pet_types', b.pet_types, 'pet_count', b.pet_count, 'pets', b.pets,
      'pet_details', b.pet_details, 'notes', b.notes, 'street_address', b.street_address,
      'vet_name', b.vet_name, 'vet_phone', b.vet_phone, 'vet_address', b.vet_address,
      'quoted_amount', b.quoted_amount, 'paid_at', b.paid_at, 'created_at', b.created_at,
      'confirmed', b.status in ('paid', 'completed'),
      'sitter_found', b.matched_sitter_application_id is not null,
      -- read through to_jsonb so this works before the payments SQL has been run
      'pay_token', case when b.status = 'quoted' then to_jsonb(b) ->> 'pay_token' end,
      'reviewed', exists (select 1 from public.owner_reviews r where r.booking_request_id = b.id),
      'review_token', case when b.status = 'completed'
        and not exists (select 1 from public.owner_reviews r where r.booking_request_id = b.id)
        then b.review_token end)
    || case when b.status in ('paid', 'completed') then jsonb_build_object(
      'sitter', (select jsonb_build_object(
          'name', s.full_name,
          'first_name', coalesce(s.public_name, split_part(s.full_name, ' ', 1)),
          'phone', s.phone, 'whatsapp_ok', s.whatsapp_ok,
          'photo_path', s.photo_path, 'about', s.public_blurb,
          'id_checked', s.id_checked_at is not null,
          'references_checked', s.references_checked_at is not null,
          'interviewed', s.interviewed_at is not null,
          'criminal_checked', s.criminal_check_at is not null,
          'rating', (select case when count(*) >= (select private.rating_min_count()) then round(avg(r.rating), 1) end
                     from public.owner_reviews r where r.sitter_application_id = s.id and r.status <> 'hidden'),
          'rating_count', (select case when count(*) >= (select private.rating_min_count()) then count(*)::integer end
                     from public.owner_reviews r where r.sitter_application_id = s.id and r.status <> 'hidden'))
        from public.sitter_applications s where s.id = b.matched_sitter_application_id),
      'checkins', coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'created_at', c.created_at, 'note', c.note, 'photo_path', c.photo_path,
          'distance_m', c.distance_m) order by c.created_at desc)
        from public.checkins c where c.booking_request_id = b.id), '[]'::jsonb))
      else '{}'::jsonb end
  from public.booking_requests b
  where b.customer_id = (select private.my_customer_id())
    and b.customer_id is not null
    and b.status <> 'spam'
  order by b.start_date desc, b.created_at desc;
$$;

revoke execute on function public.claim_customer_profile(), public.my_bookings() from public, anon;
grant execute on function public.claim_customer_profile(), public.my_bookings() to authenticated;
revoke execute on function private.my_customer_id(), private.is_my_paid_booking_text(text),
  private.is_my_own_pet_photo(text), private.is_my_sitters_photo(text) from public, anon;
grant execute on function private.my_customer_id(), private.is_my_paid_booking_text(text),
  private.is_my_own_pet_photo(text), private.is_my_sitters_photo(text) to authenticated;

-- ---------- Storage: photos the owner may open ----------
drop policy if exists "Owners view check-in photos of their bookings" on storage.objects;
create policy "Owners view check-in photos of their bookings" on storage.objects
  for select to authenticated
  using (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = 'checkins'
         and private.is_my_paid_booking_text((storage.foldername(name))[2]));
drop policy if exists "Owners view their own pet photos" on storage.objects;
create policy "Owners view their own pet photos" on storage.objects
  for select to authenticated
  using (bucket_id = 'pet-photos' and private.is_my_own_pet_photo(name));
drop policy if exists "Owners view their sitter's photo" on storage.objects;
create policy "Owners view their sitter's photo" on storage.objects
  for select to authenticated
  using (bucket_id = 'sitter-photos' and private.is_my_sitters_photo(name));

-- ---------- History ----------
-- Changes made by an owner's login show as "owner" in the history.
do $$
begin
  if to_regclass('public.audit_log') is not null then
    alter table public.audit_log drop constraint if exists audit_log_actor_kind_check;
    alter table public.audit_log add constraint audit_log_actor_kind_check
      check (actor_kind in ('admin', 'sitter', 'owner', 'user', 'website', 'system'));
  end if;
end $$;
