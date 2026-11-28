-- =====================================================================
-- Give one login access to the admin dashboard (/admin/)
-- =====================================================================
-- 1. Supabase dashboard > Authentication > Users > Add user > Create new user.
--    Enter your email and a strong password, and tick "Auto Confirm User".
-- 2. SQL Editor > New query > paste this, put your email in the last line, Run.
--
-- Only accounts with role 'admin' in public.profiles can read or change the
-- booking requests, applications and messages. The website can never set
-- this role itself: it can only be set here, as the database owner.

insert into public.profiles (id, role, full_name, email)
select u.id, 'admin', 'Admin', u.email
from auth.users u
where u.email = lower('YOUR-EMAIL@furkidshome.co.za')
on conflict (id) do update set role = 'admin';
