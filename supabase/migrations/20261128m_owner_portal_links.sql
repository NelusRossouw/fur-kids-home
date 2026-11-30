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
