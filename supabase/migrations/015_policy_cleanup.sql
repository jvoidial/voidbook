-- ═══════════════════════════════════════════════════════════════
-- 015_policy_cleanup.sql
-- Drop the policies left behind by the tables' first incarnation.
--
-- RLS policies are permissive and OR'd, so a leftover policy is not harmless:
-- it *widens* the table. The live project carried an older set alongside the
-- current one, and `communities_authenticated_create` was an INSERT policy with
-- no `with check` at all — any signed-in user could create a community owned by
-- somebody else. The rest duplicate a policy that is still there.
--
-- Every table keeps its canonical set: businesses_*_own, communities_*_own,
-- listings_*, *_read_all. Guarded with `if exists`, so this is a no-op on a
-- database that never had the legacy set.
-- ═══════════════════════════════════════════════════════════════

-- ── businesses: replaced by businesses_read_all / *_own ──────
drop policy if exists "businesses_owner_insert" on public.businesses;
drop policy if exists "businesses_owner_update" on public.businesses;
drop policy if exists "businesses_owner_delete" on public.businesses;
drop policy if exists "businesses_public_read"  on public.businesses;

-- ── communities: replaced by communities_read_all / *_own ────
-- `communities_authenticated_create` had no ownership check.
drop policy if exists "communities_authenticated_create" on public.communities;
drop policy if exists "communities_public_read" on public.communities;

-- ── marketplace_listings: replaced by listings_* ─────────────
drop policy if exists "marketplace_provider_insert_own" on public.marketplace_listings;
drop policy if exists "marketplace_provider_update_own" on public.marketplace_listings;
drop policy if exists "marketplace_provider_delete_own" on public.marketplace_listings;
drop policy if exists "marketplace_provider_read_own"   on public.marketplace_listings;
drop policy if exists "marketplace_public_active_read"  on public.marketplace_listings;

notify pgrst, 'reload schema';
