-- =====================================================================
-- Owner reviews: written on our own site, approved by an admin, then shown
-- =====================================================================
-- How it works:
--   1. After a sitting is completed, the admin sends the owner their private
--      review link (/leave-a-review.html?t=<token>) by WhatsApp or email.
--   2. The owner gives 1 to 5 stars, a comment and the name to show.
--      One review per booking. It arrives as "pending".
--   3. The admin approves or hides it in the dashboard (Reviews tab).
--      Approved reviews show on the home page and on the sitter's card.
-- These are separate from Google reviews. Safe to run more than once.

-- A private, unguessable link per booking.
alter table public.booking_requests
  add column if not exists review_token uuid not null default gen_random_uuid();
create unique index if not exists booking_requests_review_token_key on public.booking_requests (review_token);

create table if not exists public.owner_reviews (
  id                    uuid primary key default gen_random_uuid(),
  booking_request_id    uuid not null unique references public.booking_requests (id) on delete cascade,
  customer_id           uuid references public.customers (id) on delete set null,
  sitter_application_id uuid references public.sitter_applications (id) on delete set null,
  rating                smallint not null check (rating between 1 and 5),
  comment               text check (char_length(comment) <= 1000),
  display_name          text not null check (char_length(display_name) between 1 and 60),
  publish_consent       boolean not null default false,   -- owner agreed it may be shown on the website
  status                text not null default 'pending' check (status in ('pending', 'approved', 'hidden')),
  approved_at           timestamptz,
  admin_notes           text check (char_length(admin_notes) <= 2000),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (status <> 'approved' or publish_consent)          -- never show a review the owner didn't agree to share
);
create index if not exists owner_reviews_sitter_idx on public.owner_reviews (sitter_application_id) where status = 'approved';
drop trigger if exists set_updated_at on public.owner_reviews;
create trigger set_updated_at before update on public.owner_reviews
  for each row execute function public.set_updated_at();

alter table public.owner_reviews enable row level security;
revoke all on public.owner_reviews from anon, authenticated;
grant select, update, delete on public.owner_reviews to authenticated;
drop policy if exists "Admins manage reviews" on public.owner_reviews;
create policy "Admins manage reviews" on public.owner_reviews
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------- The review page ----------
-- What the review page may show for a link: only what the owner already knows.
create or replace function public.review_info(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'owner_first_name', split_part(b.full_name, ' ', 1),
    'suggested_name', split_part(b.full_name, ' ', 1) ||
       case when position(' ' in trim(b.full_name)) > 0
            then ' ' || upper(left(split_part(trim(b.full_name), ' ', array_length(regexp_split_to_array(trim(b.full_name), '\s+'), 1)), 1)) || '.'
            else '' end,
    'service_code', b.service_code,
    'start_date', b.start_date, 'end_date', b.end_date,
    'sitter_name', case when s.id is not null then coalesce(s.public_name, split_part(s.full_name, ' ', 1)) end,
    'can_review', b.status = 'completed' and r.id is null,
    'already_reviewed', r.id is not null,
    'completed', b.status = 'completed')
  from public.booking_requests b
  left join public.sitter_applications s on s.id = b.matched_sitter_application_id
  left join public.owner_reviews r on r.booking_request_id = b.id
  where b.review_token = p_token;
$$;

create or replace function public.submit_review(
  p_token uuid, p_rating integer, p_comment text, p_display_name text, p_publish_consent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.booking_requests;
begin
  select * into b from public.booking_requests where review_token = p_token;
  if not found then raise exception 'This review link is not valid'; end if;
  if b.status <> 'completed' then raise exception 'You can leave a review once the sitting is completed'; end if;
  if exists (select 1 from public.owner_reviews where booking_request_id = b.id) then
    raise exception 'Thank you, we already have your review for this sitting';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'Please choose 1 to 5 stars'; end if;
  if char_length(trim(coalesce(p_display_name, ''))) not between 1 and 60 then raise exception 'Please enter the name to show'; end if;
  if char_length(coalesce(p_comment, '')) > 1000 then raise exception 'Please keep the review under 1000 characters'; end if;
  insert into public.owner_reviews (booking_request_id, customer_id, sitter_application_id, rating, comment, display_name, publish_consent)
  values (b.id, b.customer_id, b.matched_sitter_application_id, p_rating,
          nullif(trim(coalesce(p_comment, '')), ''), trim(p_display_name), coalesce(p_publish_consent, false));
end $$;

-- ---------- What the website shows ----------
create or replace function public.public_reviews()
returns table (
  display_name text, rating smallint, comment text, service_code text,
  suburb_name text, sitter_name text, reviewed_on date)
language sql stable security definer set search_path = '' as $$
  select r.display_name, r.rating, r.comment, b.service_code,
    coalesce(sb.name, b.area_other),
    case when s.status = 'approved' and s.show_on_site then coalesce(s.public_name, split_part(s.full_name, ' ', 1)) end,
    r.created_at::date
  from public.owner_reviews r
  join public.booking_requests b on b.id = r.booking_request_id
  left join public.suburbs sb on sb.slug = b.suburb_slug
  left join public.sitter_applications s on s.id = r.sitter_application_id
  where r.status = 'approved' and r.publish_consent
  order by r.created_at desc
  limit 50;
$$;

-- Sitter cards also get their star rating.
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
    (select count(*)::integer from public.owner_reviews r where r.sitter_application_id = s.id and r.status = 'approved' and r.publish_consent),
    (select round(avg(r.rating), 1) from public.owner_reviews r where r.sitter_application_id = s.id and r.status = 'approved' and r.publish_consent)
  from public.sitter_applications s
  where s.status = 'approved' and s.show_on_site
  order by s.created_at;
$$;

revoke execute on function public.review_info(uuid), public.submit_review(uuid, integer, text, text, boolean),
  public.public_reviews(), public.public_sitters() from public;
grant execute on function public.review_info(uuid), public.submit_review(uuid, integer, text, text, boolean),
  public.public_reviews(), public.public_sitters() to anon, authenticated;
