-- =====================================================================
-- Admin dashboard: payment and payout tracking on booking requests
-- =====================================================================
-- Adds four columns so a booking request can be followed from request to
-- paid to sitter paid out. Additive only: no existing data is changed.
-- Already included in supabase/schema.sql for fresh projects.

alter table public.booking_requests
  add column if not exists paid_at                 timestamptz,
  add column if not exists sitter_payout           numeric(10,2) check (sitter_payout >= 0),
  add column if not exists sitter_paid_at          timestamptz,
  add column if not exists sitter_payout_reference text check (char_length(sitter_payout_reference) <= 120);

-- Finding sitters who are owed money.
create index if not exists booking_requests_payout_owed_idx
  on public.booking_requests (sitter_paid_at) where sitter_payout is not null;
