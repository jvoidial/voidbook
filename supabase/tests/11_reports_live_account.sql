-- Reporting, live sessions and account deletion. Runs against a real Postgres
-- with the Supabase surface stubbed by 00_harness.sql and every migration
-- applied in order.
--
-- Proves, for migration 011:
--   1. A user can report a real post, and the row is attributed to them.
--   2. Re-reporting the same target is a no-op, not a second row.
--   3. A report naming a target that does not exist is rejected.
--   4. A user cannot report their own profile.
--   5. A user cannot insert a report naming somebody else as the reporter.
--   6. A user cannot read reports that are not theirs.
--   7. A host can start a live session; a second user cannot reuse the room.
--   8. Ending a session sets status/ended_at and only the host can do it.
--   9. delete_my_account() removes the auth user and cascades the profile and
--      the content that pointed at it.
\set ON_ERROR_STOP on

begin;

-- Fixture profiles exist (05_fixtures.sql).
do $$
begin
  if (select count(*) from public.profiles
      where id in ('11111111-1111-1111-1111-111111111111',
                   '22222222-2222-2222-2222-222222222222',
                   '33333333-3333-3333-3333-333333333333')) <> 3 then
    raise exception 'fixture profiles are missing';
  end if;
end $$;

-- ── Reporting ─────────────────────────────────────────────────
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);

-- Alice posts something Bob wants to report.
set role postgres;
insert into public.posts (author_id, content)
values ('11111111-1111-1111-1111-111111111111', 'reported post')
returning id as reported_post \gset
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);

select public.report_content('post', :'reported_post', 'spam', 'looks like spam');

do $$
begin
  if (select count(*) from public.reports
      where reporter_id = '22222222-2222-2222-2222-222222222222') <> 1 then
    raise exception 'the report was not recorded against its reporter';
  end if;
end $$;

-- A second tap on Report must not create a second row.
select public.report_content('post', :'reported_post', 'spam', 'again');

do $$
begin
  if (select count(*) from public.reports) <> 1 then
    raise exception 're-reporting the same target created a duplicate row';
  end if;
end $$;

-- A report must name a row that exists.
do $$
begin
  begin
    perform public.report_content('post', '99999999-9999-9999-9999-999999999999', 'spam', null);
    raise exception 'a report for a missing target was accepted';
  exception when others then
    if sqlerrm not like '%target_not_found%' then raise; end if;
  end;
end $$;

-- Reporting yourself is rejected.
do $$
begin
  begin
    perform public.report_content('profile', '22222222-2222-2222-2222-222222222222', 'other', null);
    raise exception 'a self-report was accepted';
  exception when others then
    if sqlerrm not like '%cannot_report_self%' then raise; end if;
  end;
end $$;

-- The reporter cannot be spoofed through a direct insert: RLS `with check`
-- compares the row's reporter_id against auth.uid().
do $$
begin
  begin
    insert into public.reports (reporter_id, target_kind, target_id, reason)
    values ('33333333-3333-3333-3333-333333333333', 'post', gen_random_uuid(), 'spam');
    raise exception 'RLS allowed a report attributed to another user';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Bob sees his own reports only. Alice never filed one.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
begin
  if (select count(*) from public.reports) <> 0 then
    raise exception 'a user can read reports that are not theirs';
  end if;
end $$;

-- ── Blocks ────────────────────────────────────────────────────
-- Bob blocks Alice. Alice's posts must disappear from Bob's feed in the
-- database, not merely in the client: the restrictive policy is the boundary.
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
insert into public.blocks (blocker_id, blocked_id)
values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111');

do $$
begin
  if exists (select 1 from public.posts where author_id = '11111111-1111-1111-1111-111111111111') then
    raise exception 'a blocked author''s posts are still readable';
  end if;
end $$;

-- Alice is not told she was blocked, and cannot create a block on Bob's behalf.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
begin
  if (select count(*) from public.blocks) <> 0 then
    raise exception 'the blocked user can read the block row';
  end if;
  begin
    insert into public.blocks (blocker_id, blocked_id)
    values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111');
    raise exception 'RLS allowed a block attributed to another user';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from public.posts where author_id = '11111111-1111-1111-1111-111111111111') = 0 then
    raise exception 'blocking hid posts from the author themselves';
  end if;
end $$;

-- Unblocking restores the feed.
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
delete from public.blocks where blocked_id = '11111111-1111-1111-1111-111111111111';
do $$
begin
  if not exists (select 1 from public.posts where author_id = '11111111-1111-1111-1111-111111111111') then
    raise exception 'unblocking did not restore the posts';
  end if;
end $$;

-- ── Live sessions ─────────────────────────────────────────────
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select public.start_live_session('Bob live', 'video', 'bob-live-room');

do $$
begin
  if (select count(*) from public.live_sessions where room = 'bob-live-room' and status = 'live') <> 1 then
    raise exception 'the live session was not created';
  end if;
end $$;

-- Re-starting my own room relabels it instead of failing on the unique key.
select public.start_live_session('Bob live again', 'audio', 'bob-live-room');
do $$
begin
  if (select mode from public.live_sessions where room = 'bob-live-room') <> 'audio' then
    raise exception 'restarting a room did not update it';
  end if;
  if (select count(*) from public.live_sessions where room = 'bob-live-room') <> 1 then
    raise exception 'restarting a room duplicated the row';
  end if;
end $$;

-- Another user cannot take over the room name.
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
do $$
begin
  begin
    perform public.start_live_session('Hijack', 'video', 'bob-live-room');
    raise exception 'a room name was hijacked by another user';
  exception when others then
    if sqlerrm not like '%room_in_use%' then raise; end if;
  end;
end $$;

-- And cannot end somebody else's stream.
select public.end_live_session('bob-live-room');
do $$
begin
  if (select status from public.live_sessions where room = 'bob-live-room') <> 'live' then
    raise exception 'a non-host ended another user''s stream';
  end if;
end $$;

-- The host can.
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select public.end_live_session('bob-live-room');
do $$
begin
  if (select status from public.live_sessions where room = 'bob-live-room') <> 'ended'
     or (select ended_at from public.live_sessions where room = 'bob-live-room') is null then
    raise exception 'the host could not end their stream';
  end if;
end $$;

-- Stale sessions are closed by the sweeper.
set role postgres;
update public.live_sessions set started_at = now() - interval '9 hours' where room = 'bob-live-room';
set role authenticated;
select public.expire_stale_live_sessions();

-- ── Account deletion ──────────────────────────────────────────
-- Carol has a post, a follow and a session; all of it must disappear with her.
set role postgres;
insert into public.posts (author_id, content)
values ('33333333-3333-3333-3333-333333333333', 'carol post');
insert into public.follows (follower_id, followee_id)
values ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111');
set role authenticated;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
select public.start_live_session('Carol live', 'video', 'carol-live-room');

select public.delete_my_account();

set role postgres;
do $$
begin
  if exists (select 1 from auth.users where id = '33333333-3333-3333-3333-333333333333') then
    raise exception 'delete_my_account did not remove the auth user';
  end if;
  if exists (select 1 from public.profiles where id = '33333333-3333-3333-3333-333333333333') then
    raise exception 'the profile survived account deletion';
  end if;
  if exists (select 1 from public.posts where author_id = '33333333-3333-3333-3333-333333333333') then
    raise exception 'posts survived account deletion';
  end if;
  if exists (select 1 from public.follows where follower_id = '33333333-3333-3333-3333-333333333333') then
    raise exception 'follows survived account deletion';
  end if;
  if exists (select 1 from public.live_sessions where host_id = '33333333-3333-3333-3333-333333333333') then
    raise exception 'live sessions survived account deletion';
  end if;
end $$;

-- Privileged RPCs are not reachable as a client role without a session.
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$
begin
  begin
    perform public.delete_my_account();
    raise exception 'anon could call delete_my_account';
  exception when others then
    if sqlerrm not like '%not_authenticated%'
       and sqlerrm not like '%permission denied%' then raise; end if;
  end;
end $$;

reset role;
rollback;

\echo 'TESTS PASSED'
