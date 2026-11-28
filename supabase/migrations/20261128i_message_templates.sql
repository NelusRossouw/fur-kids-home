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
