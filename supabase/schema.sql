-- =====================================================================
-- Fur Kids Home Sitters: Supabase database schema
-- =====================================================================
-- How to use: Supabase dashboard > SQL Editor > New query > paste this
-- whole file > Run. It is safe to run on a brand-new project.
--
-- Part A  Lookup tables (suburbs, services). Public can read.
-- Part B  Website intake tables (step 1). The public website can only
--         INSERT. Nobody can read them except admins in the dashboard.
-- Part C  Full marketplace tables (step 2 web app, from about 50
--         bookings). Created now so the data model is ready; they stay
--         empty until owners and sitters get logins.
--
-- Security: Row Level Security is on for EVERY table. The website uses
-- the publishable (anon) key, which can only insert into the three
-- intake tables, and only into the columns a visitor should fill in.
-- Never put the service_role / secret key in the website.
--
-- Amounts are in rand. Every table has id, created_at, updated_at.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- =====================================================================
-- PART A: Lookup tables
-- =====================================================================
create table public.suburbs (
  id          bigint generated always as identity primary key,
  slug        text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name        text not null,
  city        text not null default 'Gqeberha',
  phase       smallint not null default 1 check (phase between 1 and 3),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.service_types (
  id              bigint generated always as identity primary key,
  code            text not null unique check (code ~ '^[a-z0-9_]+$'),
  name            text not null,
  unit            text not null check (unit in ('night', 'day', 'visit')),
  visits_per_day  smallint not null default 1,
  guide_price_min numeric(10,2) not null,
  guide_price_max numeric(10,2) not null,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (guide_price_max >= guide_price_min)
);

insert into public.suburbs (slug, name, phase) values
  ('walmer',           'Walmer',           1),
  ('summerstrand',     'Summerstrand',     1),
  ('mill-park',        'Mill Park',        1),
  ('lovemore-heights', 'Lovemore Heights', 1),
  ('sunridge-park',    'Sunridge Park',    1),
  ('charlo',           'Charlo',           1);

insert into public.service_types (code, name, unit, visits_per_day, guide_price_min, guide_price_max) values
  ('house_sit',           'House sitting',      'night', 0, 300, 450),
  ('drop_in_twice_daily', 'Twice-daily visits', 'day',   2, 220, 300),
  ('drop_in_once',        'Single visit',       'visit', 1, 120, 160);

-- =====================================================================
-- PART B: Website intake tables (step 1)
-- =====================================================================
-- Statuses are for you to manage in the Supabase Table Editor.

create table public.booking_requests (
  id              uuid primary key default gen_random_uuid(),
  -- Filled in by the website
  service_code    text not null references public.service_types (code),
  suburb_slug     text references public.suburbs (slug),
  area_other      text check (char_length(area_other) <= 80),
  street_address  text check (char_length(street_address) <= 200),  -- private: admins only
  address_lat     numeric(9,6) check (address_lat between -90 and 90),
  address_lon     numeric(9,6) check (address_lon between -180 and 180),
  pets            jsonb not null default '[]'::jsonb   -- [{name, type, age, photo_path}]
                  check (jsonb_typeof(pets) = 'array' and jsonb_array_length(pets) <= 20 and pg_column_size(pets) <= 8000),
  vet_name        text check (char_length(vet_name) <= 120),
  vet_phone       text check (char_length(vet_phone) <= 20),
  vet_address     text check (char_length(vet_address) <= 200),
  start_date      date not null,
  end_date        date not null,
  pet_types       text[] not null default '{}'
                  check (pet_types <@ array['dog','cat','bird','small_pet','fish','other']),
  pet_count       smallint not null check (pet_count between 1 and 20),
  pet_details     text check (char_length(pet_details) <= 2000),
  full_name       text not null check (char_length(full_name) between 2 and 120),
  email           text not null check (char_length(email) <= 160 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone           text not null check (char_length(phone) between 9 and 20),
  whatsapp_ok     boolean not null default true,
  notes           text check (char_length(notes) <= 2000),
  how_heard       text check (char_length(how_heard) <= 60),
  source          text check (char_length(source) <= 60),
  popia_consent   boolean not null check (popia_consent),
  -- Managed by you
  status          text not null default 'new'
                  check (status in ('new', 'contacted', 'matched', 'quoted', 'paid', 'completed', 'cancelled', 'spam')),
  matched_sitter_application_id uuid,
  quoted_amount   numeric(10,2),
  yoco_reference  text,
  paid_at         timestamptz,
  sitter_payout   numeric(10,2) check (sitter_payout >= 0),
  sitter_paid_at  timestamptz,
  sitter_payout_reference text check (char_length(sitter_payout_reference) <= 120),
  admin_notes     text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (end_date >= start_date),
  check (suburb_slug is not null or area_other is not null)
);

create table public.sitter_applications (
  id               uuid primary key default gen_random_uuid(),
  -- Filled in by the website
  full_name        text not null check (char_length(full_name) between 2 and 120),
  email            text not null check (char_length(email) <= 160 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone            text not null check (char_length(phone) between 9 and 20),
  whatsapp_ok      boolean not null default true,
  home_suburb_slug text references public.suburbs (slug),
  area_other       text check (char_length(area_other) <= 80),
  suburbs_covered  text[] not null default '{}' check (cardinality(suburbs_covered) between 1 and 20),
  has_transport    boolean not null default false,
  services_offered text[] not null default '{}'
                   check (cardinality(services_offered) >= 1
                          and services_offered <@ array['house_sit','drop_in_twice_daily','drop_in_once']),
  pet_types        text[] not null default '{}'
                   check (pet_types <@ array['dog','cat','bird','small_pet','fish','other']),
  availability     text check (char_length(availability) <= 300),
  experience       text not null check (char_length(experience) <= 2000),
  about            text check (char_length(about) <= 2000),
  how_heard        text check (char_length(how_heard) <= 60),
  source           text check (char_length(source) <= 60),
  consent_checks   boolean not null check (consent_checks),
  popia_consent    boolean not null check (popia_consent),
  -- Managed by you
  status           text not null default 'applied'
                   check (status in ('applied', 'interviewing', 'approved', 'paused', 'rejected', 'spam')),
  id_checked_at    timestamptz,
  references_checked_at timestamptz,
  interviewed_at   timestamptz,
  criminal_check_at timestamptz,
  -- Public profile, shown on the website only when approved and show_on_site
  show_on_site     boolean not null default false,
  public_name      text check (char_length(public_name) between 2 and 40),
  public_blurb     text check (char_length(public_blurb) <= 300),
  photo_path       text check (char_length(photo_path) <= 200),   -- in the private sitter-photos bucket
  website_consent  boolean not null default false,               -- ticked by the sitter on the form
  street_address   text check (char_length(street_address) <= 200),  -- private: matching only
  address_lat      numeric(9,6) check (address_lat between -90 and 90),
  address_lon      numeric(9,6) check (address_lon between -180 and 180),
  travel_km        smallint check (travel_km between 1 and 100),
  admin_notes      text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (home_suburb_slug is not null or area_other is not null)
);

alter table public.booking_requests
  add constraint booking_requests_matched_sitter_fk
  foreign key (matched_sitter_application_id) references public.sitter_applications (id) on delete set null;

create table public.contact_messages (
  id             uuid primary key default gen_random_uuid(),
  full_name      text not null check (char_length(full_name) between 2 and 120),
  email          text not null check (char_length(email) <= 160 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone          text check (char_length(phone) <= 20),
  message        text not null check (char_length(message) between 1 and 3000),
  source         text check (char_length(source) <= 60),
  popia_consent  boolean not null check (popia_consent),
  handled        boolean not null default false,
  admin_notes    text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index on public.booking_requests (status, created_at desc);
create index on public.sitter_applications (status, created_at desc);
create index on public.contact_messages (handled, created_at desc);
create index booking_requests_payout_owed_idx
  on public.booking_requests (sitter_paid_at) where sitter_payout is not null;

-- =====================================================================
-- PART C: Full marketplace tables (step 2 web app)
-- =====================================================================
-- profiles.id is the Supabase Auth user id.

create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  role              text not null default 'owner' check (role in ('owner', 'sitter', 'admin')),
  full_name         text not null,
  email             text,
  cell              text,
  whatsapp_ok       boolean not null default true,
  popia_consent_at  timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Policy helpers live in a "private" schema that the website API doesn't
-- expose, so nobody can call them directly over the internet.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- True when the logged-in user is an admin. SECURITY DEFINER so policies
-- can call it without tripping over profiles' own RLS.
create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'
  );
$$;

create table public.owners (
  id                 uuid primary key default gen_random_uuid(),
  profile_id         uuid not null unique references public.profiles (id) on delete cascade,
  suburb_id          bigint references public.suburbs (id),
  street_address     text,           -- shared with the confirmed sitter by you, not via RLS
  vet_name           text,
  vet_phone          text,
  emergency_contact  text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table public.sitters (
  id                 uuid primary key default gen_random_uuid(),
  profile_id         uuid not null unique references public.profiles (id) on delete cascade,
  application_id     uuid references public.sitter_applications (id) on delete set null,
  home_suburb_id     bigint references public.suburbs (id),
  bio                text,
  has_transport      boolean not null default false,
  max_pets           smallint,
  pet_types          text[] not null default '{}',
  status             text not null default 'applied'
                     check (status in ('applied', 'approved', 'paused', 'rejected')),
  id_checked_at      timestamptz,
  references_checked_at timestamptz,
  criminal_check_at  timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table public.sitter_suburbs (
  id          bigint generated always as identity primary key,
  sitter_id   uuid not null references public.sitters (id) on delete cascade,
  suburb_id   bigint not null references public.suburbs (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (sitter_id, suburb_id)
);

create table public.sitter_services (
  id               bigint generated always as identity primary key,
  sitter_id        uuid not null references public.sitters (id) on delete cascade,
  service_type_id  bigint not null references public.service_types (id),
  rate             numeric(10,2),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (sitter_id, service_type_id)
);

-- Files live in a PRIVATE storage bucket; only admins can read them (POPIA).
create table public.sitter_documents (
  id           uuid primary key default gen_random_uuid(),
  sitter_id    uuid not null references public.sitters (id) on delete cascade,
  doc_type     text not null check (doc_type in ('id', 'criminal_check', 'reference', 'other')),
  file_path    text not null,
  verified_by  uuid references public.profiles (id),
  verified_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.pets (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.owners (id) on delete cascade,
  name           text not null,
  species        text not null check (species in ('dog','cat','bird','small_pet','fish','other')),
  breed          text,
  size           text check (size in ('small', 'medium', 'large', 'giant')),
  age_years      numeric(4,1),
  feeding_notes  text,
  medical_notes  text,
  photo_path     text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table public.bookings (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references public.owners (id),
  sitter_id        uuid references public.sitters (id),          -- empty until matched
  service_type_id  bigint not null references public.service_types (id),
  suburb_id        bigint not null references public.suburbs (id),
  request_id       uuid references public.booking_requests (id) on delete set null,
  start_date       date not null,
  end_date         date not null,
  status           text not null default 'requested'
                   check (status in ('requested', 'matched', 'confirmed', 'paid', 'in_progress', 'completed', 'cancelled')),
  total_price      numeric(10,2),
  platform_fee     numeric(10,2),
  sitter_payout    numeric(10,2),
  yoco_reference   text,
  paid_at          timestamptz,
  sitter_paid_at   timestamptz,
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.booking_pets (
  id          bigint generated always as identity primary key,
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  pet_id      uuid not null references public.pets (id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (booking_id, pet_id)
);

create table public.visits (
  id              uuid primary key default gen_random_uuid(),
  booking_id      uuid not null references public.bookings (id) on delete cascade,
  slot            text not null check (slot in ('morning', 'evening', 'overnight', 'single')),
  scheduled_for   timestamptz,
  checked_in_at   timestamptz,
  checked_out_at  timestamptz,
  latitude        numeric(9,6),
  longitude       numeric(9,6),
  photo_path      text,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table public.reviews (
  id           uuid primary key default gen_random_uuid(),
  booking_id   uuid not null references public.bookings (id) on delete cascade,
  reviewer_id  uuid not null references public.profiles (id),
  reviewee_id  uuid not null references public.profiles (id),
  rating       smallint not null check (rating between 1 and 5),
  comment      text check (char_length(comment) <= 2000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (booking_id, reviewer_id)
);

create table public.payouts (
  id              uuid primary key default gen_random_uuid(),
  sitter_id       uuid not null references public.sitters (id),
  amount          numeric(10,2) not null check (amount > 0),
  paid_on         date not null,
  bank_reference  text,
  booking_ids     uuid[] not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- Indexes on foreign keys used by policies and lookups
create index on public.owners (suburb_id);
create index on public.sitters (home_suburb_id);
create index on public.sitter_suburbs (suburb_id);
create index on public.sitter_services (service_type_id);
create index on public.sitter_documents (sitter_id);
create index on public.pets (owner_id);
create index on public.bookings (owner_id);
create index on public.bookings (sitter_id);
create index on public.bookings (status, start_date);
create index on public.booking_pets (pet_id);
create index on public.visits (booking_id);
create index on public.reviews (reviewee_id);
create index on public.payouts (sitter_id);
create index on public.booking_requests (matched_sitter_application_id);
create index on public.booking_requests (service_code);
create index on public.booking_requests (suburb_slug);
create index on public.bookings (request_id);
create index on public.bookings (service_type_id);
create index on public.bookings (suburb_id);
create index on public.reviews (reviewer_id);
create index on public.sitter_applications (home_suburb_slug);
create index on public.sitter_documents (verified_by);
create index on public.sitters (application_id);

-- Ownership helpers (SECURITY DEFINER avoids RLS recursion between tables)
create or replace function private.my_owner_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select o.id from public.owners o where o.profile_id = (select auth.uid());
$$;

create or replace function private.my_sitter_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select s.id from public.sitters s where s.profile_id = (select auth.uid());
$$;

-- updated_at triggers on every table
do $$
declare t text;
begin
  foreach t in array array[
    'suburbs','service_types','booking_requests','sitter_applications','contact_messages',
    'profiles','owners','sitters','sitter_suburbs','sitter_services','sitter_documents',
    'pets','bookings','booking_pets','visits','reviews','payouts']
  loop
    execute format(
      'create trigger set_updated_at before update on public.%I
       for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

-- =====================================================================
-- ROW LEVEL SECURITY
-- =====================================================================
-- Turn RLS on for every table, and start from no privileges for the
-- public roles. Then grant back only what each role needs.
do $$
declare t text;
begin
  foreach t in array array[
    'suburbs','service_types','booking_requests','sitter_applications','contact_messages',
    'profiles','owners','sitters','sitter_suburbs','sitter_services','sitter_documents',
    'pets','bookings','booking_pets','visits','reviews','payouts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---------- Lookup tables: anyone can read active rows; admins manage ----------
grant select on public.suburbs, public.service_types to anon, authenticated;
grant insert, update, delete on public.suburbs, public.service_types to authenticated;

create policy "Anyone can read active suburbs" on public.suburbs
  for select to anon using (active);
create policy "Logged-in users read suburbs" on public.suburbs
  for select to authenticated using (active or (select private.is_admin()));
create policy "Admins manage suburbs" on public.suburbs
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "Anyone can read active services" on public.service_types
  for select to anon using (active);
create policy "Logged-in users read services" on public.service_types
  for select to authenticated using (active or (select private.is_admin()));
create policy "Admins manage services" on public.service_types
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------- Intake tables: website can INSERT only, into visitor columns ----------
grant insert (service_code, suburb_slug, area_other, street_address, address_lat, address_lon, pets,
              vet_name, vet_phone, vet_address, start_date, end_date, pet_types, pet_count,
              pet_details, full_name, email, phone, whatsapp_ok, notes, how_heard, source, popia_consent)
  on public.booking_requests to anon, authenticated;

grant insert (full_name, email, phone, whatsapp_ok, home_suburb_slug, area_other, suburbs_covered,
              has_transport, services_offered, pet_types, availability, experience, about, how_heard,
              source, consent_checks, popia_consent, photo_path, website_consent,
              street_address, address_lat, address_lon, travel_km)
  on public.sitter_applications to anon, authenticated;

grant insert (full_name, email, phone, message, source, popia_consent)
  on public.contact_messages to anon, authenticated;

create policy "Website can submit booking requests" on public.booking_requests
  for insert to anon, authenticated with check (status = 'new');
create policy "Website can submit sitter applications" on public.sitter_applications
  for insert to anon, authenticated with check (status = 'applied');
create policy "Website can submit contact messages" on public.contact_messages
  for insert to anon, authenticated with check (handled = false);

-- Admins (step 2 logins) can read and manage intake. In step 1 you use the
-- dashboard Table Editor, which bypasses RLS as the database owner.
grant select, update, delete on public.booking_requests, public.sitter_applications, public.contact_messages to authenticated;
create policy "Admins manage booking requests" on public.booking_requests
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "Admins manage sitter applications" on public.sitter_applications
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "Admins manage contact messages" on public.contact_messages
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------- Step 2 tables: logged-in users only (never anon) ----------
grant select, insert, update, delete on
  public.profiles, public.owners, public.sitters, public.sitter_suburbs, public.sitter_services,
  public.sitter_documents, public.pets, public.bookings, public.booking_pets, public.visits,
  public.reviews, public.payouts
  to authenticated;

-- Guard columns that only admins may change. Logged-in users who are not
-- admins get an error if they try; the dashboard (database owner) is not affected.
create or replace function public.guard_admin_columns()
returns trigger language plpgsql set search_path = '' as $$
declare
  b public.bookings;
begin
  if current_user <> 'authenticated' or private.is_admin() then
    return new;
  end if;
  if tg_table_name = 'profiles' then
    if new.role is distinct from old.role or new.id is distinct from old.id then
      raise exception 'Only an admin can change a role';
    end if;
  elsif tg_table_name = 'sitters' then
    if (new.status, new.id_checked_at, new.references_checked_at, new.criminal_check_at, new.profile_id, new.application_id)
       is distinct from
       (old.status, old.id_checked_at, old.references_checked_at, old.criminal_check_at, old.profile_id, old.application_id) then
      raise exception 'Only an admin can change sitter status or vetting';
    end if;
  elsif tg_table_name = 'bookings' then
    b := new;
    b.notes := old.notes;
    b.updated_at := old.updated_at;
    if b is distinct from old then
      raise exception 'Only notes can be changed on a booking; contact us for anything else';
    end if;
  end if;
  return new;
end $$;

create trigger guard_admin_columns before update on public.profiles
  for each row execute function public.guard_admin_columns();
create trigger guard_admin_columns before update on public.sitters
  for each row execute function public.guard_admin_columns();
create trigger guard_admin_columns before update on public.bookings
  for each row execute function public.guard_admin_columns();

-- profiles
create policy "Read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or (select private.is_admin()));
create policy "Create own profile as owner or sitter" on public.profiles
  for insert to authenticated with check (id = (select auth.uid()) and role in ('owner', 'sitter'));
create policy "Update own profile" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "Admins manage profiles" on public.profiles
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- owners: only the owner and admins (address stays private)
create policy "Owner manages own record" on public.owners
  for all to authenticated using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()));
create policy "Admins manage owners" on public.owners
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- sitters: owners can browse approved sitters; sitters see and edit their own
-- record, but only admins can change status or vetting dates (see the guard trigger).
create policy "Logged-in users see approved sitters" on public.sitters
  for select to authenticated using (status = 'approved' or profile_id = (select auth.uid()) or (select private.is_admin()));
create policy "Sitter creates own record" on public.sitters
  for insert to authenticated with check (profile_id = (select auth.uid()) and status = 'applied'
                                          and id_checked_at is null and criminal_check_at is null);
create policy "Sitter updates own record" on public.sitters
  for update to authenticated using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()));
create policy "Admins manage sitters" on public.sitters
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- sitter_suburbs / sitter_services: public to logged-in users, managed by the sitter
create policy "Logged-in users see sitter suburbs" on public.sitter_suburbs
  for select to authenticated using (true);
create policy "Sitter manages own suburbs" on public.sitter_suburbs
  for all to authenticated using (sitter_id = (select private.my_sitter_id()) or (select private.is_admin()))
  with check (sitter_id = (select private.my_sitter_id()) or (select private.is_admin()));
create policy "Logged-in users see sitter services" on public.sitter_services
  for select to authenticated using (true);
create policy "Sitter manages own services" on public.sitter_services
  for all to authenticated using (sitter_id = (select private.my_sitter_id()) or (select private.is_admin()))
  with check (sitter_id = (select private.my_sitter_id()) or (select private.is_admin()));

-- sitter_documents: admins only
create policy "Admins only: sitter documents" on public.sitter_documents
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- pets: owner manages; assigned sitter can read pets on their bookings
create policy "Owner manages own pets" on public.pets
  for all to authenticated using (owner_id = (select private.my_owner_id()))
  with check (owner_id = (select private.my_owner_id()));
create policy "Assigned sitter reads booked pets" on public.pets
  for select to authenticated using (exists (
    select 1 from public.booking_pets bp join public.bookings b on b.id = bp.booking_id
    where bp.pet_id = pets.id and b.sitter_id = (select private.my_sitter_id())
      and b.status in ('confirmed', 'paid', 'in_progress', 'completed')));
create policy "Admins manage pets" on public.pets
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- bookings: owners see their own and can request; sitters see assigned ones.
-- Prices, matching and payment fields are changed by admins only (guard trigger).
create policy "Owner reads own bookings" on public.bookings
  for select to authenticated using (owner_id = (select private.my_owner_id()));
create policy "Owner requests a booking" on public.bookings
  for insert to authenticated with check (owner_id = (select private.my_owner_id()) and status = 'requested'
                                          and sitter_id is null and total_price is null and paid_at is null);
create policy "Owner edits notes on own booking" on public.bookings
  for update to authenticated using (owner_id = (select private.my_owner_id()))
  with check (owner_id = (select private.my_owner_id()));
create policy "Sitter reads assigned bookings" on public.bookings
  for select to authenticated using (sitter_id = (select private.my_sitter_id()));
create policy "Admins manage bookings" on public.bookings
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- booking_pets
create policy "Owner manages pets on own bookings" on public.booking_pets
  for all to authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id and b.owner_id = (select private.my_owner_id())))
  with check (exists (select 1 from public.bookings b where b.id = booking_id and b.owner_id = (select private.my_owner_id()))
              and exists (select 1 from public.pets p where p.id = pet_id and p.owner_id = (select private.my_owner_id())));
create policy "Sitter reads pets on assigned bookings" on public.booking_pets
  for select to authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id and b.sitter_id = (select private.my_sitter_id())));
create policy "Admins manage booking pets" on public.booking_pets
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- visits: assigned sitter records them; owner reads them
create policy "Sitter manages visits on assigned bookings" on public.visits
  for all to authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id and b.sitter_id = (select private.my_sitter_id())))
  with check (exists (select 1 from public.bookings b where b.id = booking_id and b.sitter_id = (select private.my_sitter_id())
                      and b.status in ('paid', 'in_progress')));
create policy "Owner reads visits on own bookings" on public.visits
  for select to authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id and b.owner_id = (select private.my_owner_id())));
create policy "Admins manage visits" on public.visits
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- reviews: one per side per completed booking; reviews are visible to logged-in users
create policy "Logged-in users read reviews" on public.reviews
  for select to authenticated using (true);
create policy "Booking party reviews the other side" on public.reviews
  for insert to authenticated with check (
    reviewer_id = (select auth.uid())
    and exists (
      select 1 from public.bookings b
      join public.owners o on o.id = b.owner_id
      join public.sitters s on s.id = b.sitter_id
      where b.id = booking_id and b.status = 'completed'
        and ((o.profile_id = reviewer_id and s.profile_id = reviewee_id)
          or (s.profile_id = reviewer_id and o.profile_id = reviewee_id))));
create policy "Admins manage reviews" on public.reviews
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- payouts: sitters see their own; admins manage
create policy "Sitter reads own payouts" on public.payouts
  for select to authenticated using (sitter_id = (select private.my_sitter_id()));
create policy "Admins manage payouts" on public.payouts
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- Helper functions are for policies, not for calling over the API.
revoke execute on function private.is_admin(), private.my_owner_id(), private.my_sitter_id() from public, anon;
grant execute on function private.is_admin(), private.my_owner_id(), private.my_sitter_id() to authenticated;
revoke execute on function public.set_updated_at(), public.guard_admin_columns() from public, anon, authenticated;

-- Public list of approved sitters for the website (public columns only).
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

-- =====================================================================
-- STORAGE: private buckets for sitter documents and visit photos
-- =====================================================================
-- sitter-documents and visit-photos have no policies, so only the dashboard
-- can open them. pet-photos and sitter-photos: see the policies below.
-- Never make any bucket public (POPIA).
insert into storage.buckets (id, name, public) values
  ('sitter-documents', 'sitter-documents', false),
  ('visit-photos', 'visit-photos', false)
on conflict (id) do nothing;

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


-- =====================================================================
-- SITTER PORTAL (/sitter/): sitter logins and visit check-ins
-- =====================================================================
-- See supabase/migrations/20261128d_sitter_portal.sql for how it works.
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

-- Reminders:
-- * Never store alarm codes or gate codes. Owners give them to the sitter
--   directly once a booking is confirmed.
-- * The free tier has no automatic backups: export the tables weekly.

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

-- What this adds (additive only, nothing existing is changed or removed):
--
-- * booking_requests gets a secret pay link code (pay_token), a short EFT
--   reference (payment_reference, e.g. FK-7Q4M2), the payment method and
--   the Zoho invoice fields.
-- * payments: one row per payment attempt (a Yoco checkout) or recorded
--   payment (EFT). Admins can read it. Only the edge functions write it.
-- * integration_settings and webhook_events: private to the edge
--   functions (Yoco webhook secret, Zoho tokens, received webhooks). Nobody
--   can read them through the website API, not even admins.
-- * record_booking_payment(): marks a payment succeeded and the booking
--   paid in one step. Only the edge functions (service role) can call it.
--
-- Everything stays unused until the Yoco and Zoho secrets are added in
-- Supabase > Edge Functions > Secrets. Safe to run more than once.

-- ---------- Short, unambiguous EFT references ----------
-- 5 characters from 31 (no 0/O, 1/I/L): about 28 million combinations.
create or replace function private.new_payment_reference()
returns text language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  ref text;
begin
  loop
    ref := 'FK-';
    for i in 1..5 loop
      ref := ref || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.booking_requests where payment_reference = ref);
  end loop;
  return ref;
end $$;
revoke execute on function private.new_payment_reference() from public, anon, authenticated;

-- ---------- Booking request columns ----------
alter table public.booking_requests
  add column if not exists pay_token           text unique check (char_length(pay_token) >= 32),
  add column if not exists payment_reference   text unique check (char_length(payment_reference) <= 20),
  add column if not exists payment_method      text check (payment_method in ('card', 'eft', 'other')),
  add column if not exists zoho_contact_id     text check (char_length(zoho_contact_id) <= 40),
  add column if not exists zoho_invoice_id     text check (char_length(zoho_invoice_id) <= 40),
  add column if not exists zoho_invoice_number text check (char_length(zoho_invoice_number) <= 40),
  add column if not exists invoice_status      text check (invoice_status in ('draft', 'sent', 'paid', 'void', 'error')),
  add column if not exists invoice_sent_at     timestamptz,
  add column if not exists invoice_error       text check (char_length(invoice_error) <= 500);

-- New requests get both automatically. A trigger (not a column default)
-- does it, so the website's anonymous visitors never need access to the
-- private schema. Visitors can't choose their own values.
create or replace function private.set_payment_codes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.pay_token is null then
    new.pay_token := coalesce(case when tg_op = 'UPDATE' then old.pay_token end,
                              replace(gen_random_uuid()::text, '-', ''));
  end if;
  if tg_op = 'INSERT' or new.payment_reference is null then
    new.payment_reference := coalesce(case when tg_op = 'UPDATE' then old.payment_reference end,
                                      private.new_payment_reference());
  end if;
  return new;
end $$;
revoke execute on function private.set_payment_codes() from public, anon, authenticated;
drop trigger if exists set_payment_codes on public.booking_requests;
create trigger set_payment_codes before insert or update of pay_token, payment_reference on public.booking_requests
  for each row execute function private.set_payment_codes();

-- Existing requests get their codes now.
update public.booking_requests set pay_token = replace(gen_random_uuid()::text, '-', '') where pay_token is null;
update public.booking_requests set payment_reference = private.new_payment_reference() where payment_reference is null;
alter table public.booking_requests alter column pay_token set not null;
alter table public.booking_requests alter column payment_reference set not null;

-- ---------- Payments ----------
create table if not exists public.payments (
  id                 uuid primary key default gen_random_uuid(),
  booking_request_id uuid not null references public.booking_requests (id) on delete cascade,
  method             text not null check (method in ('card', 'eft', 'other')),
  provider           text not null check (provider in ('yoco', 'manual')),
  status             text not null default 'pending'
                     check (status in ('pending', 'succeeded', 'failed', 'cancelled', 'refunded')),
  amount             numeric(10,2) not null check (amount > 0),
  currency           text not null default 'ZAR' check (currency = 'ZAR'),
  yoco_checkout_id   text unique check (char_length(yoco_checkout_id) <= 80),
  yoco_payment_id    text unique check (char_length(yoco_payment_id) <= 80),
  yoco_mode          text check (yoco_mode in ('test', 'live')),
  checkout_url       text check (char_length(checkout_url) <= 500),
  reference          text check (char_length(reference) <= 120),   -- bank reference for EFT
  paid_at            timestamptz,
  recorded_by        uuid references auth.users (id) on delete set null,
  zoho_payment_id    text check (char_length(zoho_payment_id) <= 40),
  notes              text check (char_length(notes) <= 1000),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists payments_booking_idx on public.payments (booking_request_id, created_at desc);
drop trigger if exists set_updated_at on public.payments;
create trigger set_updated_at before update on public.payments
  for each row execute function public.set_updated_at();

alter table public.payments enable row level security;
revoke all on public.payments from anon, authenticated;
grant select on public.payments to authenticated;
drop policy if exists "Admins read payments" on public.payments;
create policy "Admins read payments" on public.payments
  for select to authenticated using ((select private.is_admin()));

-- ---------- Edge-function-only tables ----------
-- RLS on with no policies, and no grants: only the service role (used by
-- the edge functions, which bypasses RLS) can touch these.
create table if not exists public.integration_settings (
  key         text primary key check (char_length(key) <= 60),
  value       jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
drop trigger if exists set_updated_at on public.integration_settings;
create trigger set_updated_at before update on public.integration_settings
  for each row execute function public.set_updated_at();
alter table public.integration_settings enable row level security;
revoke all on public.integration_settings from anon, authenticated;

create table if not exists public.webhook_events (
  id            text primary key check (char_length(id) <= 120),   -- the webhook-id header
  provider      text not null default 'yoco',
  type          text,
  payload       jsonb not null,
  processed_at  timestamptz,
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
drop trigger if exists set_updated_at on public.webhook_events;
create trigger set_updated_at before update on public.webhook_events
  for each row execute function public.set_updated_at();
alter table public.webhook_events enable row level security;
revoke all on public.webhook_events from anon, authenticated;

-- ---------- Record a payment and mark the booking paid ----------
-- Card: pass the Yoco checkout id. The pending row made when the owner
-- pressed "Pay by card" becomes succeeded. Calling it again for the same
-- checkout changes nothing (Yoco can send the same event twice).
-- EFT/other: no checkout id. A new succeeded row is added.
-- The booking moves to 'paid' unless it's already further along
-- (completed) or closed (cancelled/spam), which are left as they are.
create or replace function public.record_booking_payment(
  p_booking_id  uuid,
  p_method      text,
  p_amount      numeric,
  p_paid_at     timestamptz default now(),
  p_checkout_id text default null,
  p_payment_id  text default null,
  p_reference   text default null,
  p_recorded_by uuid default null,
  p_notes       text default null
) returns public.payments
language plpgsql security definer set search_path = '' as $$
declare
  pay public.payments;
begin
  if p_checkout_id is not null then
    select * into pay from public.payments where yoco_checkout_id = p_checkout_id for update;
    if not found then
      raise exception 'Unknown Yoco checkout %', p_checkout_id;
    end if;
    if pay.booking_request_id <> p_booking_id then
      raise exception 'Checkout % belongs to another booking', p_checkout_id;
    end if;
    if pay.status = 'succeeded' then
      return pay;                       -- already done
    end if;
    update public.payments
       set status = 'succeeded', paid_at = coalesce(p_paid_at, now()), yoco_payment_id = p_payment_id,
           notes = coalesce(p_notes, notes)
     where id = pay.id
    returning * into pay;
  else
    insert into public.payments (booking_request_id, method, provider, status, amount, reference,
                                 paid_at, recorded_by, notes)
    values (p_booking_id, p_method, 'manual', 'succeeded', p_amount, p_reference,
            coalesce(p_paid_at, now()), p_recorded_by, p_notes)
    returning * into pay;
  end if;

  update public.booking_requests
     set status = case when status in ('new', 'contacted', 'matched', 'quoted') then 'paid' else status end,
         paid_at = coalesce(paid_at, pay.paid_at),
         payment_method = pay.method,
         yoco_reference = case when pay.provider = 'yoco' then coalesce(pay.yoco_payment_id, pay.yoco_checkout_id)
                               else yoco_reference end
   where id = p_booking_id;

  return pay;
end $$;

revoke execute on function public.record_booking_payment(uuid, text, numeric, timestamptz, text, text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.record_booking_payment(uuid, text, numeric, timestamptz, text, text, text, uuid, text)
  to service_role;

-- Reminder: Yoco keys, Zoho client secrets and bank details belong in
-- Supabase > Edge Functions > Secrets, never in this file or GitHub.
-- =====================================================================
-- Sitter banking details and the pay run
-- =====================================================================
-- Banking details are personal information (POPIA):
--   * Sitters enter them in the sitter portal. They never get direct table
--     access: they save through save_my_bank_details() and only ever see the
--     last 4 digits of the account number back.
--   * Only admins can read the full details (Pay run and Sitters screens).
--   * Any change by a sitter clears "verified", so a changed account has to
--     be checked again (for example with a call to the sitter) before you pay.
-- The pay run itself uses the payout columns that booking_requests already
-- has (sitter_payout, sitter_paid_at, sitter_payout_reference).
-- Safe to run more than once.

create table if not exists public.sitter_bank_accounts (
  sitter_application_id uuid primary key references public.sitter_applications (id) on delete cascade,
  bank_name       text not null check (char_length(bank_name) between 2 and 60),
  account_holder  text not null check (char_length(account_holder) between 2 and 100),
  account_number  text not null check (account_number ~ '^[0-9]{6,16}$'),
  branch_code     text not null check (branch_code ~ '^[0-9]{6}$'),
  account_type    text not null check (account_type in ('cheque', 'savings', 'transmission')),
  verified_at     timestamptz,           -- set by an admin after checking with the sitter
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
drop trigger if exists set_updated_at on public.sitter_bank_accounts;
create trigger set_updated_at before update on public.sitter_bank_accounts
  for each row execute function public.set_updated_at();

alter table public.sitter_bank_accounts enable row level security;
revoke all on public.sitter_bank_accounts from anon, authenticated;
grant select, update, delete on public.sitter_bank_accounts to authenticated;
drop policy if exists "Admins manage bank details" on public.sitter_bank_accounts;
create policy "Admins manage bank details" on public.sitter_bank_accounts
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------- Sitter side ----------
-- What the sitter sees of their own details: never the full account number.
create or replace function public.my_bank_details()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'bank_name', a.bank_name, 'account_holder', a.account_holder,
    'account_last4', right(a.account_number, 4), 'branch_code', a.branch_code,
    'account_type', a.account_type, 'verified', a.verified_at is not null, 'updated_at', a.updated_at)
  from public.sitter_bank_accounts a
  where a.sitter_application_id = (select private.my_application_id());
$$;

create or replace function public.save_my_bank_details(
  p_bank_name text, p_account_holder text, p_account_number text, p_branch_code text, p_account_type text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_application_id();
  num text := regexp_replace(coalesce(p_account_number, ''), '[^0-9]', '', 'g');
  br  text := regexp_replace(coalesce(p_branch_code, ''), '[^0-9]', '', 'g');
begin
  if me is null then raise exception 'Only approved sitters can save bank details'; end if;
  if num !~ '^[0-9]{6,16}$' then raise exception 'Please check the account number'; end if;
  if br !~ '^[0-9]{6}$' then raise exception 'The branch code should be 6 digits'; end if;
  if coalesce(p_account_type, '') not in ('cheque', 'savings', 'transmission') then raise exception 'Please choose the account type'; end if;
  if char_length(trim(coalesce(p_bank_name, ''))) not between 2 and 60 then raise exception 'Please enter the bank name'; end if;
  if char_length(trim(coalesce(p_account_holder, ''))) not between 2 and 100 then raise exception 'Please enter the account holder''s name'; end if;
  insert into public.sitter_bank_accounts as a
    (sitter_application_id, bank_name, account_holder, account_number, branch_code, account_type, verified_at)
  values (me, trim(p_bank_name), trim(p_account_holder), num, br, p_account_type, null)
  on conflict (sitter_application_id) do update set
    bank_name = excluded.bank_name, account_holder = excluded.account_holder,
    account_number = excluded.account_number, branch_code = excluded.branch_code,
    account_type = excluded.account_type, verified_at = null;
end $$;

revoke execute on function public.my_bank_details(), public.save_my_bank_details(text, text, text, text, text) from public, anon;
grant execute on function public.my_bank_details(), public.save_my_bank_details(text, text, text, text, text) to authenticated;

-- Sitters also see when each payout was made.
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
        from public.checkins c where c.booking_request_id = b.id), '[]'::jsonb))
      else '{}'::jsonb end
  from public.booking_requests b
  where b.matched_sitter_application_id = (select private.my_application_id())
    and b.status in ('matched', 'quoted', 'paid', 'completed')
  order by b.start_date;
$$;

-- =====================================================================
-- Customers: one record per pet owner, with every booking linked to it
-- =====================================================================
-- Every booking request from the website is linked to a customer
-- automatically: first by email (ignoring capitals), otherwise by phone
-- number (0821234567 and +27 82 123 4567 count as the same). A new email
-- and phone makes a new customer. Existing bookings are linked when this
-- runs. Customer records are private: admins only (POPIA).
-- Safe to run more than once.

create table if not exists public.customers (
  id           uuid primary key default gen_random_uuid(),
  full_name    text not null check (char_length(full_name) between 1 and 120),
  email        text check (char_length(email) <= 160),   -- stored in lower case
  phone        text check (phone ~ '^[0-9]{6,16}$'),      -- digits only, 27... for SA numbers
  whatsapp_ok  boolean not null default true,
  admin_notes  text check (char_length(admin_notes) <= 4000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists customers_email_key on public.customers (email) where email is not null;
create index if not exists customers_phone_idx on public.customers (phone);
drop trigger if exists set_updated_at on public.customers;
create trigger set_updated_at before update on public.customers
  for each row execute function public.set_updated_at();

alter table public.booking_requests
  add column if not exists customer_id uuid references public.customers (id) on delete set null;
create index if not exists booking_requests_customer_idx on public.booking_requests (customer_id);

-- 082 123 4567, +27821234567 and 27821234567 all become 27821234567.
create or replace function private.norm_phone(p text)
returns text language sql immutable set search_path = '' as $$
  select case
    when d is null or d = '' then null
    when d ~ '^0[0-9]{9}$' then '27' || substr(d, 2)
    when char_length(d) between 6 and 16 then d
    else null end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x;
$$;

-- Finds the customer for this email or phone, or creates one. Only fills in
-- missing details on an existing customer: a website visitor can't overwrite
-- a customer's name or contact details by typing their email.
create or replace function private.customer_for(p_name text, p_email text, p_phone text, p_wa boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e text := nullif(lower(trim(coalesce(p_email, ''))), '');
  ph text := private.norm_phone(p_phone);
  cid uuid;
begin
  if e is not null then select id into cid from public.customers where email = e; end if;
  if cid is null and ph is not null then
    select id into cid from public.customers where phone = ph order by created_at limit 1;
  end if;
  if cid is null then
    insert into public.customers (full_name, email, phone, whatsapp_ok)
    values (left(coalesce(nullif(trim(p_name), ''), 'Unknown'), 120), e, ph, coalesce(p_wa, true))
    returning id into cid;
  else
    update public.customers set
      email = coalesce(email, case when e is not null and not exists (select 1 from public.customers c2 where c2.email = e) then e end),
      phone = coalesce(phone, ph)
    where id = cid and (email is null or phone is null);
  end if;
  return cid;
end $$;

create or replace function private.link_booking_customer()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.customer_id := private.customer_for(new.full_name, new.email, new.phone, new.whatsapp_ok);
  return new;
end $$;

drop trigger if exists link_customer on public.booking_requests;
create trigger link_customer before insert on public.booking_requests
  for each row execute function private.link_booking_customer();

revoke execute on function private.norm_phone(text), private.customer_for(text, text, text, boolean),
  private.link_booking_customer() from public, anon, authenticated;

-- Link the bookings that already exist, oldest first.
do $$
declare r record;
begin
  for r in select id, full_name, email, phone, whatsapp_ok from public.booking_requests
           where customer_id is null order by created_at loop
    update public.booking_requests
      set customer_id = private.customer_for(r.full_name, r.email, r.phone, r.whatsapp_ok)
      where id = r.id;
  end loop;
end $$;

-- Admins only.
alter table public.customers enable row level security;
revoke all on public.customers from anon, authenticated;
grant select, insert, update, delete on public.customers to authenticated;
drop policy if exists "Admins manage customers" on public.customers;
create policy "Admins manage customers" on public.customers
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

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

-- =====================================================================
-- WhatsApp message templates, editable in the admin dashboard
-- =====================================================================
-- The dashboard and sitter portal have built-in wording for each message
-- (public/js/wa-templates.js). When the admin edits a message on the
-- WhatsApp tab, the new wording is saved here and used instead.
-- audience: 'owner' (admin to owner), 'sitter' (admin to sitter),
--           'from_sitter' (sitter to owner, shown in the sitter portal).
-- Nothing is sent automatically: buttons open WhatsApp with the text ready.
-- Safe to run more than once.

create table if not exists public.message_templates (
  id          bigint generated always as identity primary key,
  code        text not null unique check (code ~ '^[a-z0-9_]+$'),
  audience    text not null check (audience in ('owner', 'sitter', 'from_sitter')),
  name        text not null check (char_length(name) between 1 and 80),
  body        text not null check (char_length(body) between 1 and 1500),
  active      boolean not null default true,
  sort_order  smallint not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
drop trigger if exists set_updated_at on public.message_templates;
create trigger set_updated_at before update on public.message_templates
  for each row execute function public.set_updated_at();

alter table public.message_templates enable row level security;
revoke all on public.message_templates from anon, authenticated;
grant select, insert, update, delete on public.message_templates to authenticated;
grant usage on sequence public.message_templates_id_seq to authenticated;
drop policy if exists "Admins manage message templates" on public.message_templates;
create policy "Admins manage message templates" on public.message_templates
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- Sitters get only the messages meant for them to send to owners.
create or replace function public.my_message_templates()
returns table (code text, name text, body text, active boolean, sort_order smallint)
language sql stable security definer set search_path = '' as $$
  select t.code, t.name, t.body, t.active, t.sort_order
  from public.message_templates t
  where t.audience = 'from_sitter' and private.my_application_id() is not null;
$$;
revoke execute on function public.my_message_templates() from public, anon;
grant execute on function public.my_message_templates() to authenticated;

-- =====================================================================
-- Audit trail: every change to customers, bookings, sitters, bank details
-- and settings is recorded, and anything deleted can be restored
-- =====================================================================
-- Each add, change or delete writes one row to public.audit_log: when, who
-- (their login email, or "website" for a form, "system" for the SQL editor
-- and payment webhooks), the table and record, the old and new values, and
-- which fields changed. Rows are written by a database trigger, so nothing
-- can skip it, and nobody (not even an admin) can edit or delete the log.
-- Only admins can read it (POPIA: it holds the same personal data as the
-- records themselves).
--
-- public.restore_deleted(audit_id) brings back a deleted record together with
-- everything deleted with it (for example a sitter's bank details and
-- check-ins), and re-links bookings that were unlinked by that delete.
-- Safe to run more than once.

create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  tx          bigint not null default txid_current(),   -- groups changes made together
  actor_id    uuid,
  actor_email text,
  actor_kind  text not null check (actor_kind in ('admin', 'sitter', 'user', 'website', 'system')),
  table_name  text not null,
  row_id      text,
  action      text not null check (action in ('insert', 'update', 'delete', 'restore')),
  old_row     jsonb,
  new_row     jsonb,
  changed     text[]
);
create index if not exists audit_log_row_idx on public.audit_log (table_name, row_id, at desc);
-- "owner" is a pet owner signed in to the owner portal (/my/).
alter table public.audit_log drop constraint if exists audit_log_actor_kind_check;
alter table public.audit_log add constraint audit_log_actor_kind_check
  check (actor_kind in ('admin', 'sitter', 'owner', 'user', 'website', 'system'));
-- The trigger below looks up owner logins, so make sure that column exists.
alter table public.customers
  add column if not exists user_id uuid unique references auth.users (id) on delete set null,
  add column if not exists portal_link_user_id uuid unique references auth.users (id) on delete set null;
create index if not exists audit_log_at_idx on public.audit_log (at desc);
create index if not exists audit_log_tx_idx on public.audit_log (tx);

alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;
drop policy if exists "Admins read the audit log" on public.audit_log;
create policy "Admins read the audit log" on public.audit_log
  for select to authenticated using ((select private.is_admin()));

-- The trigger. Argument 0 is the table's key column (default id).
create or replace function private.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  pk     text := coalesce(tg_argv[0], 'id');
  o      jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n      jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  ch     text[];
  claims jsonb;
  uid    uuid;
  kind   text;
  act    text := lower(tg_op);
begin
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into ch
    from jsonb_object_keys(n) k
    where k <> 'updated_at' and (o -> k) is distinct from (n -> k);
    if ch is null then return null; end if;   -- nothing really changed
  end if;
  begin
    claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  exception when others then claims := null;
  end;
  uid := nullif(coalesce(claims ->> 'sub', current_setting('request.jwt.claim.sub', true)), '')::uuid;
  kind := case
    when uid is not null and exists (select 1 from public.profiles p where p.id = uid and p.role = 'admin') then 'admin'
    when uid is not null and exists (select 1 from public.sitter_applications s where s.user_id = uid) then 'sitter'
    when uid is not null and exists (select 1 from public.customers c where c.user_id = uid or c.portal_link_user_id = uid) then 'owner'
    when uid is not null then 'user'
    when coalesce(claims ->> 'role', '') in ('anon', 'authenticated') then 'website'
    else 'system' end;
  if tg_op = 'INSERT' and current_setting('fkh.audit_restore', true) = 'on' then act := 'restore'; end if;
  insert into public.audit_log (actor_id, actor_email, actor_kind, table_name, row_id, action, old_row, new_row, changed)
  values (uid, claims ->> 'email', kind, tg_table_name, coalesce(n, o) ->> pk, act, o, n, ch);
  return null;
end $$;
revoke execute on function private.audit_row() from public, anon, authenticated;

do $$
declare t record;
begin
  for t in select * from (values
      ('customers', 'id'), ('booking_requests', 'id'), ('sitter_applications', 'id'),
      ('sitter_bank_accounts', 'sitter_application_id'), ('checkins', 'id'), ('owner_reviews', 'id'),
      ('payments', 'id'), ('contact_messages', 'id'), ('profiles', 'id'),
      ('rate_settings', 'id'), ('service_types', 'id'), ('price_extras', 'id'), ('message_templates', 'id'),
      ('sitter_unavailable_days', 'id')
    ) v(tbl, pk)
  loop
    if to_regclass('public.' || t.tbl) is not null then
      execute format('drop trigger if exists audit_row on public.%I', t.tbl);
      execute format('create trigger audit_row after insert or update or delete on public.%I
                      for each row execute function private.audit_row(%L)', t.tbl, t.pk);
    end if;
  end loop;
end $$;

-- Admins can add bank details for a sitter (until now only the sitter could).
grant insert on public.sitter_bank_accounts to authenticated;

-- ---------- Restore ----------
-- Restores a deleted record and everything deleted in the same go, then puts
-- back links that the delete cleared (for example a booking's sitter).
create or replace function public.restore_deleted(p_audit_id bigint)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  e        public.audit_log;
  pending  bigint[];
  still    bigint[];
  r        public.audit_log;
  restored integer := 0;
  pk       text;
  col      text;
begin
  if not (select private.is_admin()) then raise exception 'Only an admin can restore'; end if;
  select * into e from public.audit_log where id = p_audit_id;
  if not found or e.action <> 'delete' then raise exception 'That change is not a delete'; end if;

  perform set_config('fkh.audit_restore', 'on', true);
  pending := array(select id from public.audit_log where tx = e.tx and action = 'delete' order by id);
  -- Insert in rounds: a record whose parent isn't back yet waits for the next round.
  loop
    still := '{}';
    foreach p_audit_id in array pending loop
      select * into r from public.audit_log where id = p_audit_id;
      begin
        execute format('insert into public.%I overriding system value select * from jsonb_populate_record(null::public.%I, $1)',
                       r.table_name, r.table_name) using r.old_row;
        restored := restored + 1;
      exception
        when foreign_key_violation then still := still || p_audit_id;
        when unique_violation then null;   -- it's already there
      end;
    end loop;
    exit when cardinality(still) = 0 or cardinality(still) = cardinality(pending);
    pending := still;
  end loop;
  if cardinality(still) > 0 then
    raise exception 'Some records could not be restored because something they belong to no longer exists';
  end if;

  -- Links cleared by the delete (on delete set null): put them back if nobody has changed them since.
  for r in select * from public.audit_log where tx = e.tx and action = 'update' order by id loop
    pk := case r.table_name when 'sitter_bank_accounts' then 'sitter_application_id' else 'id' end;
    foreach col in array coalesce(r.changed, '{}') loop
      if (r.new_row -> col) = 'null'::jsonb and (r.old_row -> col) <> 'null'::jsonb then
        execute format('update public.%1$I t set %2$I = (jsonb_populate_record(null::public.%1$I, $1)).%2$I
                        where t.%3$I::text = $2 and t.%2$I is null', r.table_name, col, pk)
          using r.old_row, r.row_id;
      end if;
    end loop;
  end loop;
  perform set_config('fkh.audit_restore', 'off', true);
  return restored;
end $$;
revoke execute on function public.restore_deleted(bigint) from public, anon;
grant execute on function public.restore_deleted(bigint) to authenticated;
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

-- =====================================================================
-- Owner portal links: a private link per customer, no invites needed
-- =====================================================================
-- In the admin, "Create owner portal link" on a booking (or customer) makes
-- one private link for that customer, like
--   https://www.furkidshome.co.za/my/#k=3f9c...
-- Send it on WhatsApp after payment. Tapping it signs the owner in to the
-- owner portal straight away: no email invite, no password.
--
-- How it works: the link holds a long random key (32 characters, 128 bits,
-- impossible to guess). Behind it is a login that only exists for this
-- link, with a made-up email that is never used for mail. The key is that
-- login's password. owner_link_login() swaps a valid key for the made-up
-- email, and the portal signs in with the two. From then on it's a normal
-- signed-in owner, and all the owner-portal rules apply: only their own
-- bookings, the sitter and check-ins once paid.
--
-- Safety:
--   * The link works until 60 days after the customer's last booking ends
--     (at least 60 days from when it's made). Making the link again for a
--     new booking keeps the same link and moves the date out.
--   * "New link" replaces it: the old link and anyone signed in with it stop
--     working at once. "Turn off link" does the same without a new one.
--   * Only admins can make, see or turn off links.
-- Run after 20261128l_owner_portal.sql (in the project files both are in run-in-supabase-owner-portal.sql). Safe to run more than once.
-- Afterwards, run run-in-supabase-audit-trail.sql again.

alter table public.customers
  add column if not exists portal_link_key        text unique check (portal_link_key ~ '^[0-9a-f]{32}$'),
  add column if not exists portal_link_user_id    uuid unique references auth.users (id) on delete set null,
  add column if not exists portal_link_expires_at timestamptz,
  add column if not exists portal_link_created_at timestamptz;

-- The signed-in owner's customer id: an invited login, or a link login whose
-- link is still valid. Null for anyone else.
create or replace function private.my_customer_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select c.id from public.customers c
  where c.user_id = (select auth.uid())
     or (c.portal_link_user_id = (select auth.uid()) and c.portal_link_expires_at > now())
  order by (c.user_id = (select auth.uid())) desc nulls last
  limit 1;
$$;

-- Also return the customer for link logins (which have no real email).
create or replace function public.claim_customer_profile()
returns table (id uuid, full_name text)
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  mail text;
begin
  if uid is null then return; end if;
  if not exists (select 1 from public.customers c where c.user_id = uid or c.portal_link_user_id = uid) then
    select lower(u.email) into mail from auth.users u where u.id = uid and u.email_confirmed_at is not null;
    if mail is not null then
      update public.customers c set user_id = uid, portal_linked_at = now()
      where c.email = mail and c.user_id is null;
    end if;
  end if;
  return query select c.id, c.full_name from public.customers c
    where c.id = (select private.my_customer_id());
end $$;

-- Made-up email for a link login. Never used for mail.
create or replace function private.link_email(p_customer uuid)
returns text language sql immutable set search_path = '' as $$
  select 'owner-' || p_customer::text || '@links.furkidshome.co.za';
$$;

-- The date a link stays valid until: 60 days after the last booking ends,
-- and at least 60 days from now.
create or replace function private.link_valid_until(p_customer uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select greatest(now() + interval '60 days',
    coalesce((select (max(b.end_date) + 60)::timestamptz from public.booking_requests b
              where b.customer_id = p_customer and b.status <> 'spam'), now()));
$$;

-- Removes a customer's link and its login (signs out anyone using it).
create or replace function private.drop_owner_link(p_customer uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  old uuid;
begin
  select c.portal_link_user_id into old from public.customers c where c.id = p_customer;
  update public.customers set portal_link_key = null, portal_link_user_id = null,
    portal_link_expires_at = null, portal_link_created_at = null where id = p_customer;
  if old is not null then delete from auth.users where id = old; end if;
end $$;

-- Admin: make (or keep and extend) the customer's link. p_new = true always
-- makes a fresh one and stops the old one.
create or replace function public.owner_portal_link(p_customer uuid, p_new boolean default false)
returns table (link_key text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  c public.customers;
  k text;
  uid uuid;
  until timestamptz;
begin
  if not (select private.is_admin()) then raise exception 'Only an admin can make owner portal links'; end if;
  select * into c from public.customers where id = p_customer;
  if not found then raise exception 'Customer not found'; end if;
  until := private.link_valid_until(p_customer);

  -- Keep a working link, and move its end date out if a new booking needs it.
  if not p_new and c.portal_link_key is not null and c.portal_link_user_id is not null
     and c.portal_link_expires_at > now() then
    update public.customers set portal_link_expires_at = greatest(c.portal_link_expires_at, until)
      where id = p_customer returning portal_link_expires_at into until;
    return query select c.portal_link_key, until;
    return;
  end if;

  perform private.drop_owner_link(p_customer);
  k := encode(extensions.gen_random_bytes(16), 'hex');
  uid := gen_random_uuid();
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
      private.link_email(p_customer), extensions.crypt(k, extensions.gen_salt('bf', 10)), now(),
      '{"provider":"email","providers":["email"],"fkh_owner_link":true}'::jsonb, '{}'::jsonb, now(), now(),
      '', '', '', '', '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', private.link_email(p_customer), 'email_verified', true),
      'email', now(), now(), now());
  update public.customers set portal_link_key = k, portal_link_user_id = uid,
    portal_link_expires_at = until, portal_link_created_at = now() where id = p_customer;
  return query select k, until;
end $$;

-- Admin: turn the customer's link off.
create or replace function public.revoke_owner_portal_link(p_customer uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_admin()) then raise exception 'Only an admin can turn off owner portal links'; end if;
  perform private.drop_owner_link(p_customer);
end $$;

-- The portal: swap a valid link key for its login's email. Anyone may ask,
-- but only a real, unexpired key gets an answer.
create or replace function public.owner_link_login(p_key text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{32}$' then raise exception 'This link is not complete. Please open the whole link from your message.'; end if;
  select * into c from public.customers where portal_link_key = p_key;
  if not found or c.portal_link_user_id is null then
    raise exception 'This link no longer works. It may have been replaced: please ask us for your latest link.';
  end if;
  if c.portal_link_expires_at <= now() then
    raise exception 'This link has expired. Please ask us for a new one.';
  end if;
  return private.link_email(c.id);
end $$;

revoke execute on function public.owner_portal_link(uuid, boolean), public.revoke_owner_portal_link(uuid) from public, anon;
grant execute on function public.owner_portal_link(uuid, boolean), public.revoke_owner_portal_link(uuid) to authenticated;
revoke execute on function public.owner_link_login(text) from public;
grant execute on function public.owner_link_login(text) to anon, authenticated;
revoke execute on function private.link_email(uuid), private.link_valid_until(uuid), private.drop_owner_link(uuid)
  from public, anon, authenticated;


-- =====================================================================
-- Change a sitter's profile photo (sitter portal and admin)
-- =====================================================================
-- Before this, the sitter's photo could only be added on the application
-- form. Now:
--   * Sitter portal: "Change photo" under the sitter's name. The sitter
--     takes or picks a new photo, it's shrunk on the phone and uploaded to
--     sitter-photos/sitters/<their application id>/..., then
--     set_my_sitter_photo() points their record at it. Their old photo is
--     deleted when it was one they uploaded in the portal.
--   * Admin: "Change photo" on the sitter's record. Admins could already
--     read and delete sitter photos; now they can upload them too.
-- The new photo shows straight away on the Our sitters page (if the sitter
-- is shown there) and in the owner portal of owners with a paid booking.
-- Run after 20261128c_booking_details_and_photos.sql and
-- 20261128d_sitter_portal.sql. Safe to run more than once.

-- True when the object is in the signed-in sitter's own photo folder.
create or replace function private.is_my_sitter_photo_folder(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.my_application_id()) is not null
     and (storage.foldername(object_name))[1] = 'sitters'
     and (storage.foldername(object_name))[2] = (select private.my_application_id())::text;
$$;

-- True when the object is the signed-in sitter's current photo, or in their folder.
create or replace function private.is_my_sitter_photo(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_my_sitter_photo_folder(object_name)
      or exists (select 1 from public.sitter_applications s
                 where s.user_id = (select auth.uid()) and s.status = 'approved'
                   and s.photo_path = object_name);
$$;

-- The only way a sitter changes their photo. p_path must be a photo they
-- just uploaded into their own folder. Returns the old photo's path.
create or replace function public.set_my_sitter_photo(p_path text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_application_id();
  old text;
begin
  if me is null then raise exception 'Only approved sitters can change their photo'; end if;
  if p_path is null or char_length(p_path) > 200
     or (storage.foldername(p_path))[1] is distinct from 'sitters'
     or (storage.foldername(p_path))[2] is distinct from me::text then
    raise exception 'Please upload the photo again';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'sitter-photos' and o.name = p_path) then
    raise exception 'The photo did not upload. Please try again';
  end if;
  select s.photo_path into old from public.sitter_applications s where s.id = me;
  update public.sitter_applications set photo_path = p_path where id = me;
  return old;
end $$;

revoke execute on function public.set_my_sitter_photo(text) from public, anon;
grant execute on function public.set_my_sitter_photo(text) to authenticated;
revoke execute on function private.is_my_sitter_photo_folder(text), private.is_my_sitter_photo(text) from public, anon;
grant execute on function private.is_my_sitter_photo_folder(text), private.is_my_sitter_photo(text) to authenticated;

-- ---------- Storage (private sitter-photos bucket) ----------
drop policy if exists "Sitters upload their own photo" on storage.objects;
create policy "Sitters upload their own photo" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'sitter-photos' and private.is_my_sitter_photo_folder(name));
drop policy if exists "Sitters view their own photo" on storage.objects;
create policy "Sitters view their own photo" on storage.objects
  for select to authenticated
  using (bucket_id = 'sitter-photos' and private.is_my_sitter_photo(name));
-- Only photos in their own folder, so a sitter can tidy up an old portal photo.
drop policy if exists "Sitters delete their old photos" on storage.objects;
create policy "Sitters delete their old photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'sitter-photos' and private.is_my_sitter_photo_folder(name)
         and not exists (select 1 from public.sitter_applications s where s.photo_path = name));
drop policy if exists "Admins upload sitter photos" on storage.objects;
create policy "Admins upload sitter photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'sitter-photos' and (select private.is_admin()));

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

-- =====================================================================
-- Owners can see where each check-in was recorded, on a map
-- =====================================================================
-- my_bookings() now includes each check-in's location (lat/lon), so the
-- owner can tap it to open a map, like the admin. Owners only ever get
-- check-ins of their own bookings once paid, and check-ins can only be made
-- from the day before to the day after the booking, so this is where the
-- sitter was during a visit to the owner's home. The sitter's home address
-- and payout stay hidden.
-- Run after 20261128q_checkin_located.sql. Safe to run more than once.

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
          'id', c.id, 'kind', c.kind, 'located', c.lat is not null, 'lat', c.lat, 'lon', c.lon, 'created_at', c.created_at, 'note', c.note, 'photo_path', c.photo_path,
          'distance_m', c.distance_m) order by c.created_at desc)
        from public.checkins c where c.booking_request_id = b.id), '[]'::jsonb))
      else '{}'::jsonb end
  from public.booking_requests b
  where b.customer_id = (select private.my_customer_id())
    and b.customer_id is not null
    and b.status <> 'spam'
  order by b.start_date desc, b.created_at desc;
$$;

-- =====================================================================
-- Sitter availability: days a sitter can't sit, and the admin calendar
-- =====================================================================
-- Sitters mark the days they are NOT available in the sitter portal (for
-- example a holiday). Every other day they count as available. Admins see
-- these days on the Calendar tab of the admin dashboard, next to the
-- booking requests, and can add or remove days for a sitter too.
--
-- Sitters have no direct table access: they use the three functions below,
-- which only ever touch the signed-in sitter's own days. A sitter can't mark
-- days off that overlap a sitting they are already matched to; they need to
-- contact us instead.
--
-- Run after the earlier sitter portal SQL. Safe to run more than once.
-- Then run run-in-supabase-audit-trail.sql again, so changes are recorded.

create table if not exists public.sitter_unavailable_days (
  id                    uuid primary key default gen_random_uuid(),
  sitter_application_id uuid not null references public.sitter_applications (id) on delete cascade,
  start_date            date not null,
  end_date              date not null,
  note                  text check (char_length(note) <= 200),
  added_by              text not null default 'sitter' check (added_by in ('sitter', 'admin')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (end_date >= start_date),
  check (end_date - start_date <= 366)
);
create index if not exists sitter_unavailable_days_sitter_idx
  on public.sitter_unavailable_days (sitter_application_id, end_date);
create index if not exists sitter_unavailable_days_dates_idx
  on public.sitter_unavailable_days (start_date, end_date);

drop trigger if exists set_updated_at on public.sitter_unavailable_days;
create trigger set_updated_at before update on public.sitter_unavailable_days
  for each row execute function public.set_updated_at();

alter table public.sitter_unavailable_days enable row level security;
revoke all on public.sitter_unavailable_days from anon, authenticated;
grant select, insert, update, delete on public.sitter_unavailable_days to authenticated;
drop policy if exists "Admins manage sitter unavailable days" on public.sitter_unavailable_days;
create policy "Admins manage sitter unavailable days" on public.sitter_unavailable_days
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------- Sitter portal functions ----------
-- The signed-in sitter's days off, from today on.
create or replace function public.my_unavailable_days()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', u.id, 'start_date', u.start_date, 'end_date', u.end_date,
                            'note', u.note, 'added_by', u.added_by)
  from public.sitter_unavailable_days u
  where u.sitter_application_id = (select private.my_application_id())
    and (select private.my_application_id()) is not null
    and u.end_date >= (now() at time zone 'Africa/Johannesburg')::date
  order by u.start_date, u.end_date;
$$;

-- Adds days off for the signed-in sitter. Returns the new row's id.
create or replace function public.add_my_unavailable_days(p_start date, p_end date default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_application_id();
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  e date := coalesce(p_end, p_start);
  n text := nullif(btrim(coalesce(p_note, '')), '');
  new_id uuid;
begin
  if me is null then raise exception 'Only approved sitters can mark days off'; end if;
  if p_start is null then raise exception 'Please choose the first day'; end if;
  if e < p_start then raise exception 'The last day must be on or after the first day'; end if;
  if e < today then raise exception 'Those days are already past'; end if;
  if e - p_start > 366 then raise exception 'Please choose a year or less at a time'; end if;
  if char_length(n) > 200 then raise exception 'Please keep the note under 200 characters'; end if;
  if exists (select 1 from public.booking_requests b
             where b.matched_sitter_application_id = me
               and b.status in ('matched', 'quoted', 'paid')
               and b.start_date <= e and b.end_date >= p_start) then
    raise exception 'You are booked for a sitting on some of those days. Please WhatsApp us if you can no longer do it.';
  end if;
  insert into public.sitter_unavailable_days (sitter_application_id, start_date, end_date, note, added_by)
  values (me, greatest(p_start, today), e, n, 'sitter')
  returning id into new_id;
  return new_id;
end $$;

-- Removes one of the signed-in sitter's days off.
create or replace function public.remove_my_unavailable_days(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_application_id();
begin
  if me is null then raise exception 'Only approved sitters can change days off'; end if;
  delete from public.sitter_unavailable_days u where u.id = p_id and u.sitter_application_id = me;
  if not found then raise exception 'Those days were not found. Refresh and try again.'; end if;
end $$;

revoke execute on function public.my_unavailable_days() from public, anon;
revoke execute on function public.add_my_unavailable_days(date, date, text) from public, anon;
revoke execute on function public.remove_my_unavailable_days(uuid) from public, anon;
grant execute on function public.my_unavailable_days() to authenticated;
grant execute on function public.add_my_unavailable_days(date, date, text) to authenticated;
grant execute on function public.remove_my_unavailable_days(uuid) to authenticated;

-- Record changes in the audit trail straight away if it is already set up
-- (running run-in-supabase-audit-trail.sql again does the same).
do $$
begin
  if to_regprocedure('private.audit_row()') is not null then
    drop trigger if exists audit_row on public.sitter_unavailable_days;
    create trigger audit_row after insert or update or delete on public.sitter_unavailable_days
      for each row execute function private.audit_row('id');
  end if;
end $$;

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

-- ============================================================ booking extensions (20261208a)
-- Extensions: a linked follow-on booking for the extra days, with its own price,
-- payment link, invoice and sitter payout. The original booking stays as it was paid.
alter table public.booking_requests
  add column if not exists extends_request_id uuid
    references public.booking_requests(id) on delete set null;
create index if not exists booking_requests_extends_idx
  on public.booking_requests (extends_request_id) where extends_request_id is not null;
comment on column public.booking_requests.extends_request_id is
  'Set on an extension booking: the booking it extends. Admin only (not in the public insert grant).';
