-- ═══════════════════════════════════════════════════════════════
-- 014_reconcile_local_tables.sql
-- Bring the live project's Local / Marketplace tables back in line with the
-- columns the client actually uses.
--
-- Why this exists: `009` creates those tables with `create table if not
-- exists`, so a project that already had older versions of them kept the old
-- column names and 009's later statements silently did not apply. The live
-- project ended up with:
--
--   businesses            is_paid        (client writes `paid`)
--   communities           created_by     (client writes `owner_id`)
--   marketplace_listings  price, is_active  (client writes price_cents, filters `active`)
--
-- so `insert into businesses (... paid ...)` and the whole Marketplace feed
-- failed with `column "…" does not exist`. Adding the missing columns and
-- backfilling from the legacy ones makes both shapes true, and a trigger keeps
-- the legacy column in step so anything still reading it cannot drift.
--
-- Every step is guarded on the column actually being absent, so this is a no-op
-- on a database that had 009 from the start.
-- ═══════════════════════════════════════════════════════════════

do $$
begin
  -- ── businesses.paid  <- is_paid ──────────────────────────────
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'businesses'
                    and column_name = 'paid') then
    alter table public.businesses add column paid boolean not null default false;
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'businesses'
                  and column_name = 'is_paid') then
      update public.businesses set paid = coalesce(is_paid, false);
    end if;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'businesses'
                and column_name = 'is_paid') then
    execute $fn$
      create or replace function public.sync_business_paid() returns trigger
      language plpgsql as $body$
      begin
        new.paid    := coalesce(new.paid, new.is_paid, false);
        new.is_paid := new.paid;
        return new;
      end
      $body$;
    $fn$;
    execute 'drop trigger if exists sync_business_paid on public.businesses';
    execute 'create trigger sync_business_paid before insert or update on public.businesses
             for each row execute function public.sync_business_paid()';
  end if;

  -- ── communities.owner_id  <- created_by ─────────────────────
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'communities'
                    and column_name = 'owner_id') then
    alter table public.communities add column owner_id uuid;
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'communities'
                  and column_name = 'created_by') then
      update public.communities set owner_id = created_by where owner_id is null;
    end if;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'communities'
                and column_name = 'created_by') then
    execute $fn$
      create or replace function public.sync_community_owner() returns trigger
      language plpgsql as $body$
      begin
        new.owner_id   := coalesce(new.owner_id, new.created_by);
        new.created_by := new.owner_id;
        return new;
      end $body$;
    $fn$;
    execute 'drop trigger if exists sync_community_owner on public.communities';
    execute 'create trigger sync_community_owner before insert or update on public.communities
             for each row execute function public.sync_community_owner()';
  end if;

  -- A row with no owner at all cannot be managed by anyone; leave it in place
  -- rather than deleting someone's community, but do not pretend it is owned.
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'communities'
                and column_name = 'owner_id') then
    begin
      execute 'alter table public.communities alter column owner_id set not null';
    exception when others then
      raise notice 'communities.owner_id left nullable: some rows have no owner';
    end;
  end if;

  -- ── marketplace_listings.price_cents <- price, active <- is_active ──
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'marketplace_listings'
                    and column_name = 'price_cents') then
    alter table public.marketplace_listings add column price_cents int not null default 0;
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'marketplace_listings'
                  and column_name = 'price') then
      execute 'update public.marketplace_listings
                  set price_cents = greatest(0, round(coalesce(price, 0) * 100))::int';
    end if;
  end if;

  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'marketplace_listings'
                    and column_name = 'active') then
    alter table public.marketplace_listings add column active boolean not null default true;
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'marketplace_listings'
                  and column_name = 'is_active') then
      update public.marketplace_listings set active = coalesce(is_active, true);
    end if;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'marketplace_listings'
                and column_name = 'is_active') then
    execute $fn$
      create or replace function public.sync_listing_legacy() returns trigger
      language plpgsql as $body$
      begin
        new.active    := coalesce(new.active, new.is_active, true);
        new.is_active := new.active;
        if new.price_cents is not null then
          new.price := new.price_cents::numeric / 100;
        end if;
        return new;
      end $body$;
    $fn$;
    execute 'drop trigger if exists sync_listing_legacy on public.marketplace_listings';
    execute 'create trigger sync_listing_legacy before insert or update on public.marketplace_listings
             for each row execute function public.sync_listing_legacy()';
  elsif exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'marketplace_listings'
                   and column_name = 'price') then
    execute $fn$
      create or replace function public.sync_listing_price() returns trigger
      language plpgsql as $body$
      begin
        if new.price_cents is not null then
          new.price := new.price_cents::numeric / 100;
        end if;
        return new;
      end $body$;
    $fn$;
    execute 'drop trigger if exists sync_listing_price on public.marketplace_listings';
    execute 'create trigger sync_listing_price before insert or update on public.marketplace_listings
             for each row execute function public.sync_listing_price()';
  end if;
end $$;

-- Indexes 009 would have created had the tables been new.
create index if not exists listings_active_idx on public.marketplace_listings (active);
create index if not exists businesses_paid_idx on public.businesses (paid);

notify pgrst, 'reload schema';
