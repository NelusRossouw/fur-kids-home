-- =====================================================================
-- Payments (Yoco card + EFT) and Zoho Invoice
-- =====================================================================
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
