-- =====================================================================
-- Show "Location shared" when the house has no map pin
-- =====================================================================
-- A check-in's distance from the house can only be worked out when the
-- booking's address has a map pin (picked from the address lookup). Without
-- a pin, the owner portal said "No location shared" even when the sitter's
-- phone did share it. Both portal lists now say whether a location was
-- recorded ('located'), still without giving out the sitter's exact spot.
-- Run after 20261128p_sitter_status_buttons.sql. Safe to run more than once.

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
          'id', c.id, 'kind', c.kind, 'located', c.lat is not null, 'created_at', c.created_at, 'note', c.note, 'photo_path', c.photo_path,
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
          'id', c.id, 'kind', c.kind, 'located', c.lat is not null, 'created_at', c.created_at, 'note', c.note, 'photo_path', c.photo_path,
          'distance_m', c.distance_m) order by c.created_at desc)
        from public.checkins c where c.booking_request_id = b.id), '[]'::jsonb))
      else '{}'::jsonb end
  from public.booking_requests b
  where b.customer_id = (select private.my_customer_id())
    and b.customer_id is not null
    and b.status <> 'spam'
  order by b.start_date desc, b.created_at desc;
$$;
