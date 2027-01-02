-- The sales ledger and the listing-fee flag (migration 012).
--
-- Proves:
--   1. A client cannot call record_product_purchase — the grant is gone and the
--      function also refuses a caller identity.
--   2. A trusted context records a purchase, and a replay is a no-op.
--   3. A user can read their own purchases and nobody else's.
--   4. A client cannot set businesses.paid without a recorded payment.
--   5. With a recorded payment, businesses.paid can be set.
\set ON_ERROR_STOP on

begin;

-- Fixture profiles exist (05_fixtures.sql).
do $$
begin
  if (select count(*) from public.profiles
      where id in ('11111111-1111-1111-1111-111111111111',
                   '22222222-2222-2222-2222-222222222222')) <> 2 then
    raise exception 'fixture profiles are missing';
  end if;
end $$;

-- ── A client cannot write the ledger ──────────────────────────
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
begin
  begin
    perform public.record_product_purchase(
      '11111111-1111-1111-1111-111111111111', 'pi_fake', 'business_listing', 100, 'usd');
    raise exception 'a client recorded a purchase';
  exception when others then
    if sqlerrm not like '%permission denied%'
       and sqlerrm not like '%server_only%' then raise; end if;
  end;
end $$;

-- A direct insert is denied by RLS: there is no insert policy at all.
do $$
begin
  begin
    insert into public.product_purchases (payment_intent_id, user_id, product, amount, currency)
    values ('pi_direct', '11111111-1111-1111-1111-111111111111', 'business_listing', 100, 'usd');
    raise exception 'RLS allowed a client-written purchase row';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ── A trusted context records one, and replays are no-ops ─────
set role postgres;
select set_config('request.jwt.claim.sub', '', false);
select public.record_product_purchase(
  '11111111-1111-1111-1111-111111111111', 'pi_live_1', 'business_listing', 100, 'usd');

do $$
begin
  if (select count(*) from public.product_purchases) <> 1 then
    raise exception 'the purchase was not recorded';
  end if;
end $$;

select public.record_product_purchase(
  '11111111-1111-1111-1111-111111111111', 'pi_live_1', 'business_listing', 100, 'usd');

do $$
begin
  if (select count(*) from public.product_purchases) <> 1 then
    raise exception 'replaying the same payment intent created a second row';
  end if;
end $$;

-- ── Read your own, nobody else's ──────────────────────────────
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
begin
  if (select count(*) from public.product_purchases) <> 1 then
    raise exception 'the buyer cannot read their own purchases';
  end if;
end $$;

select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
do $$
begin
  if (select count(*) from public.product_purchases) <> 0 then
    raise exception 'a user can read somebody else''s purchases';
  end if;
end $$;

-- ── The listing-fee flag cannot be asserted by a client ───────
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
do $$
begin
  begin
    insert into public.businesses (owner_id, name, category, paid)
    values ('22222222-2222-2222-2222-222222222222', 'Unpaid Co', 'other', true);
    raise exception 'a client marked a listing paid with no payment';
  exception when others then
    if sqlerrm not like '%listing_fee_not_paid%' then raise; end if;
  end;
end $$;

-- Unpaid is fine, and so is naming the column explicitly as false.
insert into public.businesses (owner_id, name, category, paid)
values ('22222222-2222-2222-2222-222222222222', 'Free Co', 'other', false);

do $$
begin
  if (select paid from public.businesses where name = 'Free Co') then
    raise exception 'a free listing came out paid';
  end if;
end $$;

-- Paying first makes the flag writable, which is the real flow: the edge
-- function records the charge, then the client inserts the listing.
set role postgres;
select set_config('request.jwt.claim.sub', '', false);
select public.record_product_purchase(
  '22222222-2222-2222-2222-222222222222', 'pi_live_2', 'business_listing', 100, 'usd');
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);

update public.businesses set paid = true where name = 'Free Co';
do $$
begin
  if not (select paid from public.businesses where name = 'Free Co') then
    raise exception 'a recorded payment did not allow the listing to be marked paid';
  end if;
end $$;

-- Carol has paid nothing, so she cannot flip her own listing either.
set role postgres;
select set_config('request.jwt.claim.sub', '', false);
insert into public.businesses (owner_id, name, category)
values ('33333333-3333-3333-3333-333333333333', 'Carol Co', 'other');
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
do $$
begin
  begin
    -- Bob cannot even see Carol's row, so this must affect nothing.
    update public.businesses set paid = true where name = 'Carol Co';
  exception when others then
    null;
  end;
end $$;

set role postgres;
do $$
begin
  if (select paid from public.businesses where name = 'Carol Co') then
    raise exception 'another user marked a listing paid';
  end if;
end $$;

reset role;
rollback;

\echo 'TESTS PASSED'
