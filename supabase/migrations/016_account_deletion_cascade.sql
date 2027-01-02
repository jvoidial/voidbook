-- ═══════════════════════════════════════════════════════════════
-- 016_account_deletion_cascade.sql
-- Make deleting an account actually possible.
--
-- `delete_my_account` deletes the row in `auth.users`, which cascades to
-- `profiles`, which cascades to everything a user owns — that was the design.
-- But the Local / Marketplace tables were created by an older 009 whose foreign
-- keys had no `on delete` rule, so they defaulted to NO ACTION and the delete
-- failed for anyone who had ever listed a business, a community or a listing:
--
--   23503: update or delete on table "profiles" violates foreign key constraint
--          "communities_created_by_fkey" on table "communities"
--
-- Found by deleting a real account against the live project rather than by
-- reading the SQL. `communities.owner_id` (added by 014) had no FK at all, which
-- is worse: it kept rows pointing at a user that no longer exists.
-- ═══════════════════════════════════════════════════════════════

do $$
begin
  -- ── businesses.owner_id ─────────────────────────────────────
  execute 'alter table public.businesses drop constraint if exists businesses_owner_id_fkey';
  execute 'alter table public.businesses
             add constraint businesses_owner_id_fkey foreign key (owner_id)
             references public.profiles (id) on delete cascade';

  -- ── communities.owner_id (canonical) and created_by (legacy) ─
  execute 'alter table public.communities drop constraint if exists communities_owner_id_fkey';
  execute 'alter table public.communities
             add constraint communities_owner_id_fkey foreign key (owner_id)
             references public.profiles (id) on delete cascade';

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'communities'
                and column_name = 'created_by') then
    execute 'alter table public.communities drop constraint if exists communities_created_by_fkey';
    execute 'alter table public.communities
               add constraint communities_created_by_fkey foreign key (created_by)
               references public.profiles (id) on delete cascade';
  end if;

  -- ── marketplace_listings.provider_id ────────────────────────
  execute 'alter table public.marketplace_listings drop constraint if exists marketplace_listings_provider_id_fkey';
  execute 'alter table public.marketplace_listings
             add constraint marketplace_listings_provider_id_fkey foreign key (provider_id)
             references public.profiles (id) on delete cascade';
end $$;

notify pgrst, 'reload schema';
