-- ═══════════════════════════════════════════════════════════════
-- 012_product_purchases.sql
--
-- The ledger of money actually received: one row per Stripe PaymentIntent.
--
-- `premium_purchases` (006) is deliberately left alone. Its primary key on the
-- intent id is what makes a replayed Premium grant a no-op, so it is an
-- entitlement record, not a sales record. It also only ever holds Premium, which
-- left the $1 business listing with no server-side trace at all: the client sent
-- `businesses.paid: true` and nothing verified it. That is the same class of bug
-- as the client-callable `activate_premium()` migration 010 removed.
--
-- Idempotent: safe to re-run.
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.product_purchases (
  -- The Stripe PaymentIntent is the natural key: one intent, one payment. A
  -- replay of the confirm action, or the webhook arriving after it, is a no-op.
  payment_intent_id text primary key,
  user_id           uuid not null references public.profiles(id) on delete cascade,
  product           text not null,
  amount            int  not null check (amount > 0),
  currency          text not null,
  created_at        timestamptz not null default now()
);

create index if not exists product_purchases_user_idx
  on public.product_purchases (user_id, created_at desc);

alter table public.product_purchases enable row level security;

-- A user can read what they bought, which is what the receipts screen shows.
drop policy if exists "product_purchases_read_own" on public.product_purchases;
create policy "product_purchases_read_own" on public.product_purchases
  for select using (auth.uid() = user_id);

-- No insert/update/delete policy on purpose. A purchase row means "Stripe was
-- paid", so only a trusted context may write one; RLS denies every client.

-- Writes one row. SECURITY DEFINER so it can bypass RLS, with the same
-- belt-and-braces check `grant_premium_entitlement` uses: EXECUTE is revoked
-- from the client roles, and the function refuses to run with a caller identity
-- as well, so a grant mistake alone does not open it.
create or replace function public.record_product_purchase(
  p_user_id           uuid,
  p_payment_intent_id text,
  p_product           text,
  p_amount            int,
  p_currency          text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  -- auth.uid() is null exactly when the call comes from the service role (the
  -- edge functions) or the SQL editor. A signed-in caller can never be trusted
  -- here: nothing about a request proves Stripe was paid.
  if auth.uid() is not null then
    raise exception 'server_only';
  end if;

  insert into public.product_purchases (payment_intent_id, user_id, product, amount, currency)
  values (p_payment_intent_id, p_user_id, p_product, p_amount, p_currency)
  on conflict (payment_intent_id) do nothing;

  return found;
end $$;

revoke all on function public.record_product_purchase(uuid, text, text, integer, text) from public;
revoke all on function public.record_product_purchase(uuid, text, text, integer, text) from anon;
revoke all on function public.record_product_purchase(uuid, text, text, integer, text) from authenticated;

-- ── The listing fee flag ──────────────────────────────────────
-- `businesses.paid` now means "a verified payment exists for this owner", and
-- this trigger is what keeps a client from asserting it. It mirrors
-- `protect_profile_privileges` (006): the column is writable by the owner
-- through RLS, so the value has to be checked separately.
create or replace function public.protect_business_paid()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Trusted context: service role, a migration, the SQL editor.
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.paid is not distinct from old.paid then
      return new;
    end if;
  end if;

  if not coalesce(new.paid, false) then
    return new;
  end if;

  if not exists (
    select 1 from public.product_purchases
    where user_id = new.owner_id and product = 'business_listing'
  ) then
    raise exception 'listing_fee_not_paid';
  end if;

  return new;
end $$;

drop trigger if exists protect_business_paid on public.businesses;
create trigger protect_business_paid
  before insert or update on public.businesses
  for each row execute function public.protect_business_paid();

-- ── PostgREST schema cache ────────────────────────────────────
notify pgrst, 'reload schema';
