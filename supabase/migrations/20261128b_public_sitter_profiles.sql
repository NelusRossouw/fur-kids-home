-- =====================================================================
-- Approved sitters on the website, by suburb
-- =====================================================================
-- Adds an opt-in public profile to each sitter application, and one
-- read-only function the website calls to list them. The function returns
-- only the public columns (display name, short blurb, areas, services,
-- pets and which vetting checks are done), never contact details, and
-- only for sitters who are approved AND have agreed to be shown.
-- Already included in supabase/schema.sql for fresh projects.

alter table public.sitter_applications
  add column if not exists show_on_site boolean not null default false,
  add column if not exists public_name  text check (char_length(public_name) between 2 and 40),
  add column if not exists public_blurb text check (char_length(public_blurb) <= 300);

create or replace function public.public_sitters()
returns table (
  public_name        text,
  blurb              text,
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
