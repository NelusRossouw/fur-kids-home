-- =====================================================================
-- Rates in the database, editable in the admin dashboard (Rates tab)
-- =====================================================================
-- Prices come from the pricing sheet (fur-kids-pricing-and-payouts.xlsx):
--   Drop-in visit R140, twice-daily visits R260 a day, house sit R380 a night,
--   30% commission (the sitter keeps 70%), plus extras and surcharges.
-- Travel: a rand-per-km rate on the sitter-to-house distance, with free km.
--
-- Who can see what:
--   * The public website reads prices, active extras and the travel rate
--     through public.public_rates(). The commission is NOT shown publicly.
--   * Only admins can change anything.
-- Safe to run more than once.

-- ---------- Base prices: extend service_types ----------
alter table public.service_types
  add column if not exists price      numeric(10,2) check (price >= 0),
  add column if not exists unit_label text check (char_length(unit_label) <= 80),
  add column if not exists included   text check (char_length(included) <= 400),
  add column if not exists sort_order smallint not null default 0;

update public.service_types set price = 380, sort_order = 1,
  unit_label = coalesce(unit_label, 'per night'),
  included = coalesce(included, 'Sitter sleeps over from evening to morning, plus morning and evening care.')
  where code = 'house_sit' and price is null;
update public.service_types set price = 260, sort_order = 2,
  unit_label = coalesce(unit_label, 'per day (2 visits)'),
  included = coalesce(included, 'Morning and evening visit with photo updates.')
  where code = 'drop_in_twice_daily' and price is null;
update public.service_types set price = 140, sort_order = 3,
  unit_label = coalesce(unit_label, 'per visit (30 to 45 min)'),
  included = coalesce(included, 'Feed, water, play or short walk, litter, photo update.')
  where code = 'drop_in_once' and price is null;

-- ---------- Extras and surcharges ----------
-- kind: 'fixed' = rand amount, 'percent' = surcharge in % (25 means 25%),
--       'free' = included at no charge (listed so owners know).
create table if not exists public.price_extras (
  id          bigint generated always as identity primary key,
  code        text not null unique check (code ~ '^[a-z0-9_]+$'),
  name        text not null check (char_length(name) between 1 and 120),
  kind        text not null default 'fixed' check (kind in ('fixed', 'percent', 'free')),
  amount      numeric(10,2) not null default 0 check (amount >= 0),
  unit_label  text check (char_length(unit_label) <= 80),
  rule        text check (char_length(rule) <= 400),
  sort_order  smallint not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (kind <> 'percent' or amount <= 100)
);
drop trigger if exists set_updated_at on public.price_extras;
create trigger set_updated_at before update on public.price_extras
  for each row execute function public.set_updated_at();

insert into public.price_extras (code, name, kind, amount, unit_label, rule, sort_order, active) values
  ('extra_pet_visit',    'Extra dog or cat (3rd pet and up)', 'fixed', 30, 'per pet, per visit',
     'Prices include up to 2 pets from the same home. Small caged pets are free when there is a dog or cat too.', 10, true),
  ('extra_pet_night',    'Extra dog or cat on a house sit', 'fixed', 50, 'per pet, per night', null, 20, true),
  ('special_care_visit', 'Puppy under 6 months, or senior or special-needs pet', 'fixed', 30, 'per pet, per visit', 'More time, more cleaning, more care.', 30, true),
  ('special_care_night', 'Puppy, senior or special-needs pet on a house sit', 'fixed', 60, 'per pet, per night', null, 40, true),
  ('medication',         'Medication by mouth, drops or cream', 'free', 0, null, 'Included at no charge.', 50, true),
  ('injection',          'Injections (for example insulin)', 'fixed', 25, 'per dose', 'Only sitters who have done it before.', 60, true),
  ('public_holiday',     'Public holiday', 'percent', 25, 'on that day or night', 'Not added on top of the peak surcharge: the higher one applies.', 70, true),
  ('peak',               'December and Easter peak', 'percent', 15, 'on every day or night', '15 December to 10 January, and Good Friday to Easter Monday.', 80, true),
  ('last_minute',        'Last-minute booking (under 48 hours'' notice)', 'fixed', 80, 'per booking', 'Goes to the sitter who changes their plans.', 90, true),
  -- Replaced by the per-km travel rate below. Switch it on in Rates if you prefer a flat fee.
  ('outside_area',       'Travel outside the launch suburbs (up to 10 km)', 'fixed', 40, 'per visit, or once per house sit', 'Flat alternative to the per-km travel rate.', 100, false),
  ('meet_greet',         'Meet-and-greet before a first booking', 'free', 0, null, 'Free and encouraged.', 110, true)
on conflict (code) do nothing;

-- ---------- Business settings: commission and travel (one row) ----------
create table if not exists public.rate_settings (
  id                   smallint primary key default 1 check (id = 1),
  commission_pct       numeric(5,2) not null default 30  check (commission_pct between 0 and 100),
  travel_per_km        numeric(10,2) not null default 5   check (travel_per_km >= 0),
  travel_free_km       numeric(6,1) not null default 5    check (travel_free_km >= 0),
  travel_round_trip    boolean not null default true,   -- charge the drive there and back
  travel_to_sitter     boolean not null default true,   -- sitter keeps the travel charge in full
  cancellation_share_pct numeric(5,2) not null default 50 check (cancellation_share_pct between 0 and 100),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
insert into public.rate_settings (id) values (1) on conflict (id) do nothing;
drop trigger if exists set_updated_at on public.rate_settings;
create trigger set_updated_at before update on public.rate_settings
  for each row execute function public.set_updated_at();

-- ---------- Security ----------
alter table public.price_extras enable row level security;
alter table public.rate_settings enable row level security;
revoke all on public.price_extras, public.rate_settings from anon, authenticated;
grant select, insert, update, delete on public.price_extras to authenticated;
grant select, update on public.rate_settings to authenticated;
grant usage on sequence public.price_extras_id_seq to authenticated;

drop policy if exists "Admins manage extras" on public.price_extras;
create policy "Admins manage extras" on public.price_extras
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
drop policy if exists "Admins manage rate settings" on public.rate_settings;
create policy "Admins manage rate settings" on public.rate_settings
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------- What the public website may read ----------
create or replace function public.public_rates()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'services', coalesce((select jsonb_agg(jsonb_build_object(
        'code', s.code, 'name', s.name, 'price', s.price, 'unit_label', s.unit_label,
        'guide_price_min', s.guide_price_min, 'guide_price_max', s.guide_price_max)
        order by s.sort_order, s.id)
      from public.service_types s where s.active), '[]'::jsonb),
    'extras', coalesce((select jsonb_agg(jsonb_build_object(
        'code', e.code, 'name', e.name, 'kind', e.kind, 'amount', e.amount,
        'unit_label', e.unit_label, 'rule', e.rule)
        order by e.sort_order, e.id)
      from public.price_extras e where e.active), '[]'::jsonb),
    'travel', (select jsonb_build_object('per_km', r.travel_per_km, 'free_km', r.travel_free_km,
        'round_trip', r.travel_round_trip) from public.rate_settings r where r.id = 1)
  );
$$;
revoke execute on function public.public_rates() from public;
grant execute on function public.public_rates() to anon, authenticated;
