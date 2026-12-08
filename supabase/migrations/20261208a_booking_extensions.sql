-- Extensions: a linked follow-on booking for the extra days, with its own price,
-- payment link, invoice and sitter payout. The original booking stays as it was paid.
alter table public.booking_requests
  add column if not exists extends_request_id uuid
    references public.booking_requests(id) on delete set null;
create index if not exists booking_requests_extends_idx
  on public.booking_requests (extends_request_id) where extends_request_id is not null;
comment on column public.booking_requests.extends_request_id is
  'Set on an extension booking: the booking it extends. Admin only (not in the public insert grant).';
