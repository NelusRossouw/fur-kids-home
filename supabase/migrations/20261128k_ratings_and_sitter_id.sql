-- =====================================================================
-- Two-way ratings, and sitter ID documents
-- =====================================================================
-- Ratings:
--   * Owners already rate their sitter (1 to 5 stars) through their private
--     review link (owner_reviews).
--   * Sitters now rate the owner (1 to 5 stars, optional comment) in the
--     sitter portal once a sitting is completed: one rating per booking,
--     which the sitter can change. Stored in customer_ratings.
--   * An average only shows once a person has at least
--     rate_settings.rating_min_count ratings (default 3). The admin can change
--     that number on the Rates screen, and can see, edit, hide and delete
--     every rating. Admins always see the raw numbers.
--   * Sitters see the owner's average (only from the minimum), never who gave
--     which rating or the comments.
--
-- Sitter ID documents (POPIA):
--   * The sitter application takes a photo of the front and back of the ID
--     (or the photo page of a passport). They go into the private bucket
--     sitter-ids: the website can only upload, never read; only admins can
--     view or delete them. Never public.
--   * Each time an admin opens them, a "view" line is written to the history.
--   * After the checks, the admin deletes the images with one button. The date
--     the ID was checked is kept; the images are not.
-- Safe to run more than once.

-- ---------- Settings ----------
alter table public.rate_settings
  add column if not exists rating_min_count smallint not null default 3 check (rating_min_count between 1 and 50);

create or replace function private.rating_min_count()
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select r.rating_min_count from public.rate_settings r where r.id = 1), 3)::integer;
$$;
revoke execute on function private.rating_min_count() from public, anon, authenticated;

-- ---------- Sitters rate owners ----------
create table if not exists public.customer_ratings (
  id                    uuid primary key default gen_random_uuid(),
  booking_request_id    uuid not null unique references public.booking_requests (id) on delete cascade,
  customer_id           uuid references public.customers (id) on delete set null,
  sitter_application_id uuid references public.sitter_applications (id) on delete set null,
  rating                smallint not null check (rating between 1 and 5),
  comment               text check (char_length(comment) <= 1000),
  hidden                boolean not null default false,   -- admin can leave it out of the average
  admin_notes           text check (char_length(admin_notes) <= 2000),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists customer_ratings_customer_idx on public.customer_ratings (customer_id) where not hidden;
drop trigger if exists set_updated_at on public.customer_ratings;
create trigger set_updated_at before update on public.customer_ratings
  for each row execute function public.set_updated_at();

alter table public.customer_ratings enable row level security;
revoke all on public.customer_ratings from anon, authenticated;
grant select, insert, update, delete on public.customer_ratings to authenticated;
drop policy if exists "Admins manage customer ratings" on public.customer_ratings;
create policy "Admins manage customer ratings" on public.customer_ratings
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- Admins can now also correct the stars on an owner's review.
grant select, update, delete on public.owner_reviews to authenticated;

-- The sitter rates (or re-rates) the owner of one of their completed sittings.
create or replace function public.rate_my_customer(p_booking uuid, p_rating integer, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b   public.booking_requests;
  me  uuid := (select private.my_application_id());
begin
  if me is null then raise exception 'Please sign in as an approved sitter'; end if;
  select * into b from public.booking_requests where id = p_booking;
  if not found or b.matched_sitter_application_id is distinct from me then raise exception 'That sitting is not yours'; end if;
  if b.status <> 'completed' then raise exception 'You can rate the owner once the sitting is completed'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'Please choose 1 to 5 stars'; end if;
  if char_length(coalesce(p_comment, '')) > 1000 then raise exception 'Please keep the comment under 1000 characters'; end if;
  insert into public.customer_ratings (booking_request_id, customer_id, sitter_application_id, rating, comment)
  values (b.id, b.customer_id, me, p_rating, nullif(trim(coalesce(p_comment, '')), ''))
  on conflict (booking_request_id) do update
    set rating = excluded.rating, comment = excluded.comment,
        customer_id = coalesce(public.customer_ratings.customer_id, excluded.customer_id);
end $$;
revoke execute on function public.rate_my_customer(uuid, integer, text) from public, anon;
grant execute on function public.rate_my_customer(uuid, integer, text) to authenticated;

-- The sitter portal list: adds the sitter's own rating of the owner, and the
-- owner's average from all sitters once they have enough ratings.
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
          'id', c.id, 'created_at', c.created_at, 'note', c.note, 'photo_path', c.photo_path,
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

-- Website sitter cards: the star average only shows from the minimum number
-- of ratings. Every owner rating counts (also those not shown as a review);
-- hidden ones don't.
create or replace function public.public_sitters()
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
  criminal_checked   boolean,
  review_count       integer,
  rating_avg         numeric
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
    s.criminal_check_at is not null,
    case when rv.n >= (select private.rating_min_count()) then rv.n else 0 end,
    case when rv.n >= (select private.rating_min_count()) then rv.avg end
  from public.sitter_applications s
  cross join lateral (
    select count(*)::integer n, round(avg(r.rating), 1) avg
    from public.owner_reviews r where r.sitter_application_id = s.id and r.status <> 'hidden') rv
  where s.status = 'approved' and s.show_on_site
  order by s.created_at;
$$;
revoke execute on function public.public_sitters() from public;
grant execute on function public.public_sitters() to anon, authenticated;

-- ---------- Sitter ID documents ----------
alter table public.sitter_applications
  add column if not exists id_front_path      text check (char_length(id_front_path) <= 200),
  add column if not exists id_back_path       text check (char_length(id_back_path) <= 200),
  add column if not exists id_images_deleted_at timestamptz;
grant insert (id_front_path, id_back_path) on public.sitter_applications to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('sitter-ids', 'sitter-ids', false, 5242880, array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Website uploads sitter IDs" on storage.objects;
create policy "Website uploads sitter IDs" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'sitter-ids' and (storage.foldername(name))[1] = 'applications');
drop policy if exists "Admins upload sitter IDs" on storage.objects;
create policy "Admins upload sitter IDs" on storage.objects
  for insert to authenticated with check (bucket_id = 'sitter-ids' and (select private.is_admin()));
drop policy if exists "Admins read sitter IDs" on storage.objects;
create policy "Admins read sitter IDs" on storage.objects
  for select to authenticated using (bucket_id = 'sitter-ids' and (select private.is_admin()));
drop policy if exists "Admins delete sitter IDs" on storage.objects;
create policy "Admins delete sitter IDs" on storage.objects
  for delete to authenticated using (bucket_id = 'sitter-ids' and (select private.is_admin()));

-- ---------- History ----------
-- Views of ID images are logged too.
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check
  check (action in ('insert', 'update', 'delete', 'restore', 'view'));

create or replace function public.log_id_view(p_sitter uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  claims jsonb;
begin
  if not (select private.is_admin()) then raise exception 'Only an admin can view ID documents'; end if;
  begin claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  exception when others then claims := null; end;
  insert into public.audit_log (actor_id, actor_email, actor_kind, table_name, row_id, action, new_row, changed)
  select auth.uid(), claims ->> 'email', 'admin', 'sitter_applications', s.id::text, 'view',
         jsonb_build_object('full_name', s.full_name), array['id_documents']
  from public.sitter_applications s where s.id = p_sitter;
end $$;
revoke execute on function public.log_id_view(uuid) from public, anon;
grant execute on function public.log_id_view(uuid) to authenticated;

do $$
begin
  if to_regprocedure('private.audit_row()') is not null then
    drop trigger if exists audit_row on public.customer_ratings;
    create trigger audit_row after insert or update or delete on public.customer_ratings
      for each row execute function private.audit_row('id');
  end if;
end $$;
