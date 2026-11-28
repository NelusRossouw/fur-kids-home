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
