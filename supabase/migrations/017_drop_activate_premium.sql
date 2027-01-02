-- 017: the free Premium button was still on the live database.
--
-- 009 created `activate_premium()`, a SECURITY DEFINER function that sets
-- is_premium = true for auth.uid(). 010 dropped it. But 009 is replayed by
-- scripts/upgrade-db.sh (every migration from 007 onwards is re-run on a
-- populated database), so each replay put the function back, and 010 was never
-- run after it.
--
-- Worse, it kept its grants on the way back:
--
--     has_function_privilege('anon', 'activate_premium()', 'EXECUTE')  = true
--
-- so with the publishable key and any account, `rpc('activate_premium')`
-- returned 204 and set is_premium = true. Confirmed on the live project:
--
--     before: is_premium -> False
--     rpc('activate_premium') -> 204
--     after : is_premium -> True
--
-- 009 no longer defines the function, so a replay can only drop it. This
-- migration clears the copies that already exist, whatever their signature, and
-- leaves a check behind: the only way to is_premium = true is a verified
-- payment, through grant_premium_entitlement, which has EXECUTE revoked from
-- anon and authenticated.

do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'activate_premium'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn.sig);
    execute format('drop function %s', fn.sig);
    raise notice 'dropped %', fn.sig;
  end loop;
end $$;

-- Anything else that grants an entitlement to the caller must not be reachable
-- by a client. This is the invariant, asserted rather than assumed: a
-- SECURITY DEFINER function whose body grants a privilege column and which
-- `authenticated` may execute is a hole.
do $$
declare
  offender record;
begin
  for offender in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and (p.prosrc ilike '%set is_premium%'
           or p.prosrc ilike '%set is_admin%'
           or p.prosrc ilike '%set is_verified%'
           or p.prosrc ilike '%is_premium = true%'
           or p.prosrc ilike '%is_admin = true%')
      and (has_function_privilege('authenticated', p.oid, 'EXECUTE')
           or has_function_privilege('anon', p.oid, 'EXECUTE'))
      and p.proname not in ('protect_profile_privileges')
  loop
    raise exception 'grant_premium_function_is_client_callable: %', offender.sig
      using hint = 'Revoke EXECUTE from anon and authenticated, or drop the function.';
  end loop;
end $$;

notify pgrst, 'reload schema';
