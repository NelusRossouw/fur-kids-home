-- =====================================================================
-- Service areas: the whole Eastern Cape, ready for all of South Africa.
-- Also: sitters' preferred starting rates per service.
-- =====================================================================
-- Areas are now province > town or city > suburb:
--   provinces  all nine, only the Eastern Cape switched on (active)
--   towns      towns and cities in each province, grouped by district
--   suburbs    the existing table, now linked to a town (town_slug)
-- Booking requests store the town (town_slug) as well as the suburb.
-- Sitters say which towns they cover (towns_covered). Ticking suburbs is
-- now optional: a sitter who ticks suburbs in a town covers only those
-- suburbs there; otherwise they cover the whole town.
--
-- To open another province later: update public.provinces set active =
-- true where code = '...'; and add its towns (and suburbs, if wanted).
--
-- Safe to run more than once. Run it in Supabase > SQL Editor.
-- =====================================================================

-- ---------- Provinces ----------
create table if not exists public.provinces (
  code        text primary key check (code ~ '^[a-z0-9-]+$'),
  name        text not null,
  active      boolean not null default false,
  sort_order  smallint not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------- Towns and cities ----------
create table if not exists public.towns (
  id             bigint generated always as identity primary key,
  slug           text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name           text not null check (char_length(name) <= 80),
  province_code  text not null references public.provinces (code),
  district       text check (char_length(district) <= 80),   -- metro or district municipality
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists towns_province_code_idx on public.towns (province_code);

drop trigger if exists set_updated_at on public.provinces;
create trigger set_updated_at before update on public.provinces
  for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.towns;
create trigger set_updated_at before update on public.towns
  for each row execute function public.set_updated_at();

alter table public.provinces enable row level security;
alter table public.towns enable row level security;

grant select on public.provinces, public.towns to anon, authenticated;
grant insert, update, delete on public.provinces, public.towns to authenticated;

drop policy if exists "Anyone can read provinces" on public.provinces;
create policy "Anyone can read provinces" on public.provinces
  for select to anon, authenticated using (true);
drop policy if exists "Admins manage provinces" on public.provinces;
create policy "Admins manage provinces" on public.provinces
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- Visitors see towns that are switched on, in provinces that are switched on.
drop policy if exists "Anyone can read active towns" on public.towns;
create policy "Anyone can read active towns" on public.towns
  for select to anon using (active and exists (
    select 1 from public.provinces p where p.code = province_code and p.active));
drop policy if exists "Logged-in users read towns" on public.towns;
create policy "Logged-in users read towns" on public.towns
  for select to authenticated using (active or (select private.is_admin()));
drop policy if exists "Admins manage towns" on public.towns;
create policy "Admins manage towns" on public.towns
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------- Suburbs belong to a town ----------
alter table public.suburbs
  add column if not exists town_slug text references public.towns (slug) on update cascade;
create index if not exists suburbs_town_slug_idx on public.suburbs (town_slug);

-- ---------- The list itself (generated from public/js/areas-data.js) ----------
insert into public.provinces (code, name, active, sort_order) values
  ('eastern-cape', 'Eastern Cape', true, 1),
  ('western-cape', 'Western Cape', false, 2),
  ('northern-cape', 'Northern Cape', false, 3),
  ('free-state', 'Free State', false, 4),
  ('kwazulu-natal', 'KwaZulu-Natal', false, 5),
  ('gauteng', 'Gauteng', false, 6),
  ('north-west', 'North West', false, 7),
  ('mpumalanga', 'Mpumalanga', false, 8),
  ('limpopo', 'Limpopo', false, 9)
on conflict (code) do update set name = excluded.name;

insert into public.towns (slug, name, province_code, district) values
  ('gqeberha', 'Gqeberha', 'eastern-cape', 'Nelson Mandela Bay'),
  ('kariega', 'Kariega', 'eastern-cape', 'Nelson Mandela Bay'),
  ('despatch', 'Despatch', 'eastern-cape', 'Nelson Mandela Bay'),
  ('east-london', 'East London', 'eastern-cape', 'Buffalo City'),
  ('qonce', 'Qonce (King William''s Town)', 'eastern-cape', 'Buffalo City'),
  ('bhisho', 'Bhisho', 'eastern-cape', 'Buffalo City'),
  ('mdantsane', 'Mdantsane', 'eastern-cape', 'Buffalo City'),
  ('jeffreys-bay', 'Jeffreys Bay', 'eastern-cape', 'Sarah Baartman'),
  ('st-francis-bay', 'St Francis Bay', 'eastern-cape', 'Sarah Baartman'),
  ('cape-st-francis', 'Cape St Francis', 'eastern-cape', 'Sarah Baartman'),
  ('humansdorp', 'Humansdorp', 'eastern-cape', 'Sarah Baartman'),
  ('hankey', 'Hankey', 'eastern-cape', 'Sarah Baartman'),
  ('patensie', 'Patensie', 'eastern-cape', 'Sarah Baartman'),
  ('kareedouw', 'Kareedouw', 'eastern-cape', 'Sarah Baartman'),
  ('makhanda', 'Makhanda (Grahamstown)', 'eastern-cape', 'Sarah Baartman'),
  ('port-alfred', 'Port Alfred', 'eastern-cape', 'Sarah Baartman'),
  ('kenton-on-sea', 'Kenton-on-Sea', 'eastern-cape', 'Sarah Baartman'),
  ('bushmans-river-mouth', 'Bushmans River Mouth', 'eastern-cape', 'Sarah Baartman'),
  ('bathurst', 'Bathurst', 'eastern-cape', 'Sarah Baartman'),
  ('alexandria', 'Alexandria', 'eastern-cape', 'Sarah Baartman'),
  ('kirkwood', 'Kirkwood', 'eastern-cape', 'Sarah Baartman'),
  ('addo', 'Addo', 'eastern-cape', 'Sarah Baartman'),
  ('graaff-reinet', 'Graaff-Reinet', 'eastern-cape', 'Sarah Baartman'),
  ('somerset-east', 'Somerset East (KwaNojoli)', 'eastern-cape', 'Sarah Baartman'),
  ('cradock', 'Cradock (Nxuba)', 'eastern-cape', 'Chris Hani'),
  ('aberdeen', 'Aberdeen', 'eastern-cape', 'Sarah Baartman'),
  ('jansenville', 'Jansenville', 'eastern-cape', 'Sarah Baartman'),
  ('willowmore', 'Willowmore', 'eastern-cape', 'Sarah Baartman'),
  ('steytlerville', 'Steytlerville', 'eastern-cape', 'Sarah Baartman'),
  ('butterworth', 'Butterworth (Gcuwa)', 'eastern-cape', 'Amathole'),
  ('dutywa', 'Dutywa', 'eastern-cape', 'Amathole'),
  ('stutterheim', 'Stutterheim', 'eastern-cape', 'Amathole'),
  ('komga', 'Komga', 'eastern-cape', 'Amathole'),
  ('kei-mouth', 'Kei Mouth', 'eastern-cape', 'Amathole'),
  ('morgan-bay', 'Morgan Bay', 'eastern-cape', 'Amathole'),
  ('cintsa', 'Cintsa', 'eastern-cape', 'Amathole'),
  ('fort-beaufort', 'Fort Beaufort', 'eastern-cape', 'Amathole'),
  ('alice', 'Alice', 'eastern-cape', 'Amathole'),
  ('hogsback', 'Hogsback', 'eastern-cape', 'Amathole'),
  ('adelaide', 'Adelaide', 'eastern-cape', 'Amathole'),
  ('bedford', 'Bedford', 'eastern-cape', 'Amathole'),
  ('peddie', 'Peddie', 'eastern-cape', 'Amathole'),
  ('cathcart', 'Cathcart', 'eastern-cape', 'Amathole'),
  ('komani', 'Komani (Queenstown)', 'eastern-cape', 'Chris Hani'),
  ('middelburg-ec', 'Middelburg', 'eastern-cape', 'Chris Hani'),
  ('molteno', 'Molteno', 'eastern-cape', 'Chris Hani'),
  ('tarkastad', 'Tarkastad', 'eastern-cape', 'Chris Hani'),
  ('cofimvaba', 'Cofimvaba', 'eastern-cape', 'Chris Hani'),
  ('ngcobo', 'Ngcobo', 'eastern-cape', 'Chris Hani'),
  ('khowa', 'Khowa (Elliot)', 'eastern-cape', 'Chris Hani'),
  ('aliwal-north', 'Aliwal North', 'eastern-cape', 'Joe Gqabi'),
  ('burgersdorp', 'Burgersdorp', 'eastern-cape', 'Joe Gqabi'),
  ('lady-grey', 'Lady Grey', 'eastern-cape', 'Joe Gqabi'),
  ('barkly-east', 'Barkly East', 'eastern-cape', 'Joe Gqabi'),
  ('maclear', 'Maclear', 'eastern-cape', 'Joe Gqabi'),
  ('ugie', 'Ugie', 'eastern-cape', 'Joe Gqabi'),
  ('sterkspruit', 'Sterkspruit', 'eastern-cape', 'Joe Gqabi'),
  ('mthatha', 'Mthatha', 'eastern-cape', 'OR Tambo'),
  ('port-st-johns', 'Port St Johns', 'eastern-cape', 'OR Tambo'),
  ('coffee-bay', 'Coffee Bay', 'eastern-cape', 'OR Tambo'),
  ('lusikisiki', 'Lusikisiki', 'eastern-cape', 'OR Tambo'),
  ('libode', 'Libode', 'eastern-cape', 'OR Tambo'),
  ('mqanduli', 'Mqanduli', 'eastern-cape', 'OR Tambo'),
  ('tsolo', 'Tsolo', 'eastern-cape', 'OR Tambo'),
  ('qumbu', 'Qumbu', 'eastern-cape', 'OR Tambo'),
  ('flagstaff', 'Flagstaff', 'eastern-cape', 'OR Tambo'),
  ('matatiele', 'Matatiele', 'eastern-cape', 'Alfred Nzo'),
  ('mount-ayliff', 'Mount Ayliff', 'eastern-cape', 'Alfred Nzo'),
  ('mount-frere', 'Mount Frere', 'eastern-cape', 'Alfred Nzo'),
  ('mbizana', 'Mbizana', 'eastern-cape', 'Alfred Nzo')
on conflict (slug) do update set name = excluded.name, province_code = excluded.province_code, district = excluded.district;

insert into public.suburbs (slug, name, city, town_slug, phase) values
  ('walmer', 'Walmer', 'Gqeberha', 'gqeberha', 1),
  ('summerstrand', 'Summerstrand', 'Gqeberha', 'gqeberha', 1),
  ('mill-park', 'Mill Park', 'Gqeberha', 'gqeberha', 1),
  ('lovemore-heights', 'Lovemore Heights', 'Gqeberha', 'gqeberha', 1),
  ('sunridge-park', 'Sunridge Park', 'Gqeberha', 'gqeberha', 1),
  ('charlo', 'Charlo', 'Gqeberha', 'gqeberha', 1),
  ('humewood', 'Humewood', 'Gqeberha', 'gqeberha', 1),
  ('south-end', 'South End', 'Gqeberha', 'gqeberha', 1),
  ('gqeberha-central', 'Central', 'Gqeberha', 'gqeberha', 1),
  ('richmond-hill', 'Richmond Hill', 'Gqeberha', 'gqeberha', 1),
  ('newton-park', 'Newton Park', 'Gqeberha', 'gqeberha', 1),
  ('westering', 'Westering', 'Gqeberha', 'gqeberha', 1),
  ('linkside', 'Linkside', 'Gqeberha', 'gqeberha', 1),
  ('kabega-park', 'Kabega Park', 'Gqeberha', 'gqeberha', 1),
  ('framesby', 'Framesby', 'Gqeberha', 'gqeberha', 1),
  ('cotswold', 'Cotswold', 'Gqeberha', 'gqeberha', 1),
  ('fernglen', 'Fernglen', 'Gqeberha', 'gqeberha', 1),
  ('greenacres', 'Greenacres', 'Gqeberha', 'gqeberha', 1),
  ('parsons-hill', 'Parsons Hill', 'Gqeberha', 'gqeberha', 1),
  ('mount-pleasant', 'Mount Pleasant', 'Gqeberha', 'gqeberha', 1),
  ('lorraine', 'Lorraine', 'Gqeberha', 'gqeberha', 1),
  ('theescombe', 'Theescombe', 'Gqeberha', 'gqeberha', 1),
  ('fairview', 'Fairview', 'Gqeberha', 'gqeberha', 1),
  ('mangold-park', 'Mangold Park', 'Gqeberha', 'gqeberha', 1),
  ('kragga-kamma', 'Kragga Kamma', 'Gqeberha', 'gqeberha', 1),
  ('seaview', 'Seaview', 'Gqeberha', 'gqeberha', 1),
  ('schoenmakerskop', 'Schoenmakerskop', 'Gqeberha', 'gqeberha', 1),
  ('sardinia-bay', 'Sardinia Bay', 'Gqeberha', 'gqeberha', 1),
  ('rowallan-park', 'Rowallan Park', 'Gqeberha', 'gqeberha', 1),
  ('algoa-park', 'Algoa Park', 'Gqeberha', 'gqeberha', 1),
  ('sherwood', 'Sherwood', 'Gqeberha', 'gqeberha', 1),
  ('bluewater-bay', 'Bluewater Bay', 'Gqeberha', 'gqeberha', 1),
  ('blue-horizon-bay', 'Blue Horizon Bay', 'Gqeberha', 'gqeberha', 1),
  ('bethelsdorp', 'Bethelsdorp', 'Gqeberha', 'gqeberha', 1),
  ('gelvandale', 'Gelvandale', 'Gqeberha', 'gqeberha', 1),
  ('malabar', 'Malabar', 'Gqeberha', 'gqeberha', 1),
  ('motherwell', 'Motherwell', 'Gqeberha', 'gqeberha', 1),
  ('new-brighton', 'New Brighton', 'Gqeberha', 'gqeberha', 1),
  ('kwazakhele', 'KwaZakhele', 'Gqeberha', 'gqeberha', 1),
  ('kwadwesi', 'KwaDwesi', 'Gqeberha', 'gqeberha', 1),
  ('kariega-central', 'Central', 'Kariega', 'kariega', 1),
  ('fairbridge-heights', 'Fairbridge Heights', 'Kariega', 'kariega', 1),
  ('vanes-estate', 'Vanes Estate', 'Kariega', 'kariega', 1),
  ('penford', 'Penford', 'Kariega', 'kariega', 1),
  ('kamesh', 'Kamesh', 'Kariega', 'kariega', 1),
  ('rosedale-kariega', 'Rosedale', 'Kariega', 'kariega', 1),
  ('kwanobuhle', 'KwaNobuhle', 'Kariega', 'kariega', 1),
  ('east-london-central', 'Central', 'East London', 'east-london', 1),
  ('vincent', 'Vincent', 'East London', 'east-london', 1),
  ('berea-el', 'Berea', 'East London', 'east-london', 1),
  ('nahoon', 'Nahoon', 'East London', 'east-london', 1),
  ('beacon-bay', 'Beacon Bay', 'East London', 'east-london', 1),
  ('gonubie', 'Gonubie', 'East London', 'east-london', 1),
  ('quigney', 'Quigney', 'East London', 'east-london', 1),
  ('southernwood-el', 'Southernwood', 'East London', 'east-london', 1),
  ('selborne', 'Selborne', 'East London', 'east-london', 1),
  ('bonnie-doon', 'Bonnie Doon', 'East London', 'east-london', 1),
  ('abbotsford', 'Abbotsford', 'East London', 'east-london', 1),
  ('baysville', 'Baysville', 'East London', 'east-london', 1),
  ('dorchester-heights', 'Dorchester Heights', 'East London', 'east-london', 1),
  ('cambridge', 'Cambridge', 'East London', 'east-london', 1),
  ('amalinda', 'Amalinda', 'East London', 'east-london', 1),
  ('haven-hills', 'Haven Hills', 'East London', 'east-london', 1),
  ('stirling', 'Stirling', 'East London', 'east-london', 1),
  ('bunkers-hill', 'Bunkers Hill', 'East London', 'east-london', 1),
  ('sunnyridge', 'Sunnyridge', 'East London', 'east-london', 1),
  ('kidds-beach', 'Kidd''s Beach', 'East London', 'east-london', 1),
  ('mthatha-central', 'Central', 'Mthatha', 'mthatha', 1),
  ('northcrest', 'Northcrest', 'Mthatha', 'mthatha', 1),
  ('mthatha-southernwood', 'Southernwood', 'Mthatha', 'mthatha', 1),
  ('fort-gale', 'Fort Gale', 'Mthatha', 'mthatha', 1),
  ('ikwezi', 'Ikwezi', 'Mthatha', 'mthatha', 1),
  ('mthatha-hillcrest', 'Hillcrest', 'Mthatha', 'mthatha', 1),
  ('ncambedlana', 'Ncambedlana', 'Mthatha', 'mthatha', 1),
  ('makhanda-central', 'Central', 'Makhanda', 'makhanda', 1),
  ('sunnyside-makhanda', 'Sunnyside', 'Makhanda', 'makhanda', 1),
  ('oatlands', 'Oatlands', 'Makhanda', 'makhanda', 1),
  ('somerset-heights', 'Somerset Heights', 'Makhanda', 'makhanda', 1),
  ('west-hill', 'West Hill', 'Makhanda', 'makhanda', 1),
  ('fort-england', 'Fort England', 'Makhanda', 'makhanda', 1),
  ('jeffreys-bay-central', 'Central', 'Jeffreys Bay', 'jeffreys-bay', 1),
  ('wavecrest', 'Wavecrest', 'Jeffreys Bay', 'jeffreys-bay', 1),
  ('aston-bay', 'Aston Bay', 'Jeffreys Bay', 'jeffreys-bay', 1),
  ('paradise-beach', 'Paradise Beach', 'Jeffreys Bay', 'jeffreys-bay', 1),
  ('kabeljous', 'Kabeljous', 'Jeffreys Bay', 'jeffreys-bay', 1),
  ('noorsekloof', 'Noorsekloof', 'Jeffreys Bay', 'jeffreys-bay', 1),
  ('c-place', 'C-Place', 'Jeffreys Bay', 'jeffreys-bay', 1),
  ('pellsrus', 'Pellsrus', 'Jeffreys Bay', 'jeffreys-bay', 1)
on conflict (slug) do update set name = excluded.name, city = excluded.city, town_slug = excluded.town_slug;

-- The six launch suburbs are in Gqeberha.
update public.suburbs set town_slug = 'gqeberha' where town_slug is null and city = 'Gqeberha';

-- ---------- Booking requests: the town ----------
alter table public.booking_requests
  add column if not exists town_slug text references public.towns (slug) on update cascade;
create index if not exists booking_requests_town_slug_idx on public.booking_requests (town_slug);
update public.booking_requests b set town_slug = s.town_slug
  from public.suburbs s where s.slug = b.suburb_slug and b.town_slug is null;
grant insert (town_slug) on public.booking_requests to anon, authenticated;

-- ---------- Sitter applications: home town, towns covered, preferred rates ----------
alter table public.sitter_applications
  add column if not exists home_town_slug text references public.towns (slug) on update cascade,
  add column if not exists towns_covered  text[] not null default '{}' check (cardinality(towns_covered) <= 60),
  -- The sitter's preferred starting rates ("from" prices), in rand. Guides only:
  -- you still set the quote and the payout on each booking.
  add column if not exists rate_visit_from numeric(10,2) check (rate_visit_from between 0 and 5000),  -- single visit
  add column if not exists rate_day_from   numeric(10,2) check (rate_day_from   between 0 and 5000),  -- two visits a day
  add column if not exists rate_night_from numeric(10,2) check (rate_night_from between 0 and 5000);  -- house sit, per night
create index if not exists sitter_applications_home_town_idx on public.sitter_applications (home_town_slug);
create index if not exists sitter_applications_towns_covered_idx on public.sitter_applications using gin (towns_covered);

-- Ticking suburbs is now optional (a sitter can cover whole towns), but every
-- sitter must still cover somewhere.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid = 'public.sitter_applications'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%cardinality(suburbs_covered)%'
      and pg_get_constraintdef(oid) not like '%towns_covered%'
  loop
    execute format('alter table public.sitter_applications drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.sitter_applications drop constraint if exists sitter_applications_covers_somewhere;
alter table public.sitter_applications add constraint sitter_applications_covers_somewhere
  check (cardinality(suburbs_covered) <= 150 and cardinality(towns_covered) + cardinality(suburbs_covered) >= 1);

-- Existing sitters: their home town and the towns of the suburbs they cover.
update public.sitter_applications a set home_town_slug = s.town_slug
  from public.suburbs s where s.slug = a.home_suburb_slug and a.home_town_slug is null;
update public.sitter_applications a set towns_covered = coalesce((
    select array_agg(distinct s.town_slug order by s.town_slug)
    from public.suburbs s where s.slug = any (a.suburbs_covered) and s.town_slug is not null), '{}')
  where cardinality(a.towns_covered) = 0;

grant insert (home_town_slug, towns_covered, rate_visit_from, rate_day_from, rate_night_from)
  on public.sitter_applications to anon, authenticated;

-- The flat travel fee no longer talks about "launch suburbs".
update public.price_extras set name = 'Travel outside the sitter''s area (up to 10 km)'
  where code = 'outside_area' and name = 'Travel outside the launch suburbs (up to 10 km)';

-- ---------- Website sitter cards: add the town and towns covered ----------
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
  rating_avg         numeric,
  home_town_slug     text,
  towns_covered      text[]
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
    case when rv.n >= (select private.rating_min_count()) then rv.avg end,
    s.home_town_slug,
    s.towns_covered
  from public.sitter_applications s
  cross join lateral (
    select count(*)::integer n, round(avg(r.rating), 1) avg
    from public.owner_reviews r where r.sitter_application_id = s.id and r.status <> 'hidden') rv
  where s.status = 'approved' and s.show_on_site
  order by s.created_at;
$$;
revoke execute on function public.public_sitters() from public;
grant execute on function public.public_sitters() to anon, authenticated;

-- ---------- Audit trail for the new lookup tables (if the audit trail is installed) ----------
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'private' and p.proname = 'audit_row') then
    drop trigger if exists audit_row on public.towns;
    create trigger audit_row after insert or update or delete on public.towns
      for each row execute function private.audit_row('id');
  end if;
end $$;

notify pgrst, 'reload schema';
