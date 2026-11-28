-- =====================================================================
-- One-tap status buttons for sitters
-- =====================================================================
-- Sitters get one-tap buttons in the sitter portal: Arrived at the house,
-- Fed, Walked, Medicine given, All well, Leaving the house, Running late.
-- Each tap saves a check-in with that kind, which the owner sees in their
-- portal and the admin on the booking. Nothing is sent on WhatsApp.
--   visit     a photo/note update (the default)
--   arrived   Arrived at the house
--   fed       Fed
--   walked    Walked
--   meds      Medicine given
--   all_well  All well
--   done      Leaving the house
--   late      Running late
-- Run after 20261128o_sitter_updates_in_portal.sql. Safe to run more than once.

alter table public.checkins drop constraint if exists checkins_kind_check;
alter table public.checkins add constraint checkins_kind_check check (kind in ('visit', 'arrived', 'fed', 'walked', 'meds', 'all_well', 'done', 'late'));

-- The check-in function accepts the new kinds.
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
  if coalesce(p_kind, 'visit') not in ('visit', 'arrived', 'fed', 'walked', 'meds', 'all_well', 'done', 'late') then raise exception 'Unknown kind of update'; end if;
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
