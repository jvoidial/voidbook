-- Supabase grants these automatically on a real project; the harness must do it
-- explicitly so RLS (not a missing GRANT) is what the tests exercise.
grant usage on schema public to anon, authenticated;
grant all on all tables in schema public to anon, authenticated;
grant all on all sequences in schema public to anon, authenticated;
grant execute on all functions in schema public to anon, authenticated;

-- The blanket function grant above would undo the `revoke` inside the migrations
-- that deliberately keep an RPC away from clients, and those tests would then
-- pass for the wrong reason. Re-apply those revokes, mirroring what a real
-- project ends up with after `supabase db push`.
revoke all on function public.grant_premium_entitlement(uuid, text, integer, text) from anon, authenticated;
revoke all on function public.admin_set_verified(uuid, boolean) from anon;
revoke all on function public.delete_my_account() from anon;
revoke all on function public.report_content(text, uuid, text, text) from anon;
revoke all on function public.start_live_session(text, text, text) from anon;
revoke all on function public.end_live_session(text) from anon;
revoke all on function public.expire_stale_live_sessions() from anon;
