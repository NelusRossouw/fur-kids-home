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
