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
