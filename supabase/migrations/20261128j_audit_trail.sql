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
<<<<<<< HEAD
  add column if not exists user_id uuid unique references auth.users (id) on delete set null,
  add column if not exists portal_link_user_id uuid unique references auth.users (id) on delete set null;
=======
  add column if not exists user_id uuid unique references auth.users (id) on delete set null;
>>>>>>> 3d423c704158ac4e84b72f66ae141473bfb6338d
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
<<<<<<< HEAD
    when uid is not null and exists (select 1 from public.customers c where c.user_id = uid or c.portal_link_user_id = uid) then 'owner'
=======
    when uid is not null and exists (select 1 from public.customers c where c.user_id = uid) then 'owner'
>>>>>>> 3d423c704158ac4e84b72f66ae141473bfb6338d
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
      ('rate_settings', 'id'), ('service_types', 'id'), ('price_extras', 'id'), ('message_templates', 'id')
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
