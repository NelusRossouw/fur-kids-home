-- =====================================================================
-- Sitter updates go to the portals, not WhatsApp
-- =====================================================================
-- Each check-in now says what kind of update it is:
--   visit    a normal check-in (the default)
--   arrived  "I've arrived"
--   done     "Visit done"
--   late     "Running a bit late"
-- The sitter picks one when checking in. The owner sees it straight away in
-- their owner portal and the admin sees it on the booking. Nothing is sent
-- on WhatsApp. Existing check-ins count as normal check-ins.
-- Safe to run more than once.

alter table public.checkins
  add column if not exists kind text not null default 'visit';
alter table public.checkins drop constraint if exists checkins_kind_check;
alter table public.checkins add constraint checkins_kind_check check (kind in ('visit', 'arrived', 'done', 'late'));

-- The check-in function takes the kind of update (new last argument).
drop function if exists public.sitter_check_in(uuid, numeric, numeric, integer, text, text);
create or replace function public.sitter_check_in(
  p_booking uuid, p_lat numeric default null, p_lon numeric default null,
  p_accuracy integer default null, p_note text default null, p_photo_path text default null,
  p_kind text default 'visit')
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
  if coalesce(p_kind, 'visit') not in ('visit', 'arrived', 'done', 'late') then raise exception 'Unknown kind of update'; end if;
  if p_lat is not null and b.address_lat is not null then
    -- Straight-line (haversine) distance in metres
    dist := round(2 * 6371000 * asin(sqrt(
      power(sin(radians(b.address_lat - p_lat) / 2), 2) +
      cos(radians(p_lat)) * cos(radians(b.address_lat)) * power(sin(radians(b.address_lon - p_lon) / 2), 2))));
  end if;
  insert into public.checkins (booking_request_id, sitter_application_id, lat, lon, accuracy_m, distance_m, note, photo_path, kind)
  values (p_booking, me, round(p_lat, 6), round(p_lon, 6), p_accuracy, dist,
          nullif(left(trim(coalesce(p_note, '')), 1000), ''), p_photo_path, coalesce(p_kind, 'visit'))
  returning id into new_id;
  return new_id;
end $$;
revoke execute on function public.sitter_check_in(uuid, numeric, numeric, integer, text, text, text) from public, anon;
grant execute on function public.sitter_check_in(uuid, numeric, numeric, integer, text, text, text) to authenticated;

-- Both portal lists now include the kind of each update.
create or replace function public.my_sittings()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
      'id', b.id, 'status', b.status, 'service_code', b.service_code,
      'suburb_slug', b.suburb_slug, 'area_other', b.area_other,
      'start_date', b.start_date, 'end_date', b.end_date,
      'pet_types', b.pet_types, 'pet_count', b.pet_count,
      'confirmed', b.status in ('paid', 'completed'),
      'sitter_payout', b.sitter_payout, 'sitter_paid_at', b.sitter_paid_at)
    || case when b.status in ('paid', 'completed') then jsonb_build_object(
      'owner_first_name', split_part(b.full_name, ' ', 1), 'owner_phone', b.phone,
      'whatsapp_ok', b.whatsapp_ok,
      'street_address', b.street_address, 'address_lat', b.address_lat, 'address_lon', b.address_lon,
      'pets', b.pets, 'pet_details', b.pet_details, 'notes', b.notes,
      'vet_name', b.vet_name, 'vet_phone', b.vet_phone, 'vet_address', b.vet_address,
      'checkins', coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'kind', c.kind, 'created_at', c.created_at, 'note', c.note, 'photo_path', c.photo_path,
          'distance_m', c.distance_m) order by c.created_at desc)
        from public.checkins c where c.booking_request_id = b.id), '[]'::jsonb),
      'my_rating', (select cr.rating from public.customer_ratings cr where cr.booking_request_id = b.id),
      'my_rating_comment', (select cr.comment from public.customer_ratings cr where cr.booking_request_id = b.id),
      'owner_rating', (select case when count(*) >= (select private.rating_min_count()) then round(avg(cr.rating), 1) end
         from public.customer_ratings cr where b.customer_id is not null and cr.customer_id = b.customer_id and not cr.hidden),
      'owner_rating_count', (select case when count(*) >= (select private.rating_min_count()) then count(*)::integer end
         from public.customer_ratings cr where b.customer_id is not null and cr.customer_id = b.customer_id and not cr.hidden))
      else '{}'::jsonb end
  from public.booking_requests b
  where b.matched_sitter_application_id = (select private.my_application_id())
    and b.status in ('matched', 'quoted', 'paid', 'completed')
  order by b.start_date;
$$;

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
          'id', c.id, 'kind', c.kind, 'created_at', c.created_at, 'note', c.note, 'photo_path', c.photo_path,
          'distance_m', c.distance_m) order by c.created_at desc)
        from public.checkins c where c.booking_request_id = b.id), '[]'::jsonb))
      else '{}'::jsonb end
  from public.booking_requests b
  where b.customer_id = (select private.my_customer_id())
    and b.customer_id is not null
    and b.status <> 'spam'
  order by b.start_date desc, b.created_at desc;
$$;
