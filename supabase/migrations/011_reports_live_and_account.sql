-- ═══════════════════════════════════════════════════════════════
-- 011_reports_live_and_account.sql
--
-- Three features that were promised by the UI but had no backend:
--
--   1. REPORTING. Every "Report" action said "not enabled yet", because no
--      `reports` table existed. A social app with user-generated content needs
--      one: Apple rejects apps that cannot report objectionable content
--      (App Store Guideline 1.2), and the same guideline requires the ability to
--      block an abusive user, which the `blocks` table below provides.
--
--   2. LIVE DISCOVERY. `daily-token` could mint a room, but nothing recorded
--      that the room existed, so a viewer had no way to find a stream. The
--      Watch tab was a "coming soon" placeholder for that reason.
--
--   3. ACCOUNT DELETION. Apple Guideline 5.1.1(v) requires an in-app way to
--      delete an account. There was no path: the profile RLS policies only
--      allow UPDATE, so a user could not remove their own account at all.
--
-- Idempotent: safe to re-run.
-- ═══════════════════════════════════════════════════════════════

-- ── 1. REPORTS ────────────────────────────────────────────────
create table if not exists public.reports (
  id          uuid primary key default uuid_generate_v4(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  -- What is being reported. Kept as (kind, id) rather than one FK per table
  -- because Postgres cannot foreign-key a polymorphic column; the RPC below is
  -- the only writer, so it checks the target actually exists.
  target_kind text not null check (target_kind in ('post', 'comment', 'profile', 'message', 'listing', 'business')),
  target_id   uuid not null,
  reason      text not null default 'other'
              check (reason in ('spam', 'harassment', 'hate', 'violence', 'sexual', 'self_harm', 'misinformation', 'impersonation', 'other')),
  details     text check (char_length(details) <= 2000),
  status      text not null default 'open' check (status in ('open', 'reviewed', 'dismissed', 'actioned')),
  created_at  timestamptz not null default now(),
  -- One open report per user per target. Re-reporting is a no-op, so a user
  -- cannot flood the queue by tapping Report repeatedly.
  unique (reporter_id, target_kind, target_id)
);

create index if not exists reports_status_idx on public.reports (status, created_at desc);
create index if not exists reports_target_idx on public.reports (target_kind, target_id);

alter table public.reports enable row level security;

-- A reporter can see their own reports (so the UI can say "already reported")
-- and nobody else's; the moderation queue reads every row through the admin
-- policy below.
drop policy if exists "reports_insert_own" on public.reports;
create policy "reports_insert_own" on public.reports
  for insert with check (auth.uid() = reporter_id);

drop policy if exists "reports_read_own" on public.reports;
create policy "reports_read_own" on public.reports
  for select using (auth.uid() = reporter_id);

drop policy if exists "reports_admin_read" on public.reports;
create policy "reports_admin_read" on public.reports
  for select using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin)
  );

drop policy if exists "reports_admin_update" on public.reports;
create policy "reports_admin_update" on public.reports
  for update using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin)
  );

-- The client cannot be trusted to name the reporter, and a polymorphic target
-- cannot be checked by RLS. This RPC writes the row with the caller's id from
-- `auth.uid()` and verifies the target exists, so a report always points at
-- something real and always belongs to its reporter.
create or replace function public.report_content(
  p_target_kind text,
  p_target_id   uuid,
  p_reason      text default 'other',
  p_details     text default null
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  target_exists boolean := false;
begin
  if me is null then
    raise exception 'not_authenticated';
  end if;

  if p_target_kind not in ('post', 'comment', 'profile', 'message', 'listing', 'business') then
    raise exception 'invalid_target_kind';
  end if;

  -- Reporting yourself is always a mistake, never a moderation signal.
  if p_target_kind = 'profile' and p_target_id = me then
    raise exception 'cannot_report_self';
  end if;

  -- Existence check per table, so a report cannot reference a random uuid.
  execute format(
    'select exists (select 1 from public.%I where id = $1)',
    case p_target_kind
      when 'post'     then 'posts'
      when 'comment'  then 'comments'
      when 'profile'  then 'profiles'
      when 'message'  then 'messages'
      when 'listing'  then 'marketplace_listings'
      when 'business' then 'businesses'
    end
  ) into target_exists using p_target_id;

  if not target_exists then
    raise exception 'target_not_found';
  end if;

  insert into public.reports (reporter_id, target_kind, target_id, reason, details)
  values (me, p_target_kind, p_target_id, coalesce(p_reason, 'other'), p_details)
  on conflict (reporter_id, target_kind, target_id) do nothing;

  return found;
end $$;

revoke all on function public.report_content(text, uuid, text, text) from public;
revoke all on function public.report_content(text, uuid, text, text) from anon;
grant execute on function public.report_content(text, uuid, text, text) to authenticated;

-- ── 1b. BLOCKS ────────────────────────────────────────────────
-- Blocking is the other half of reporting: a mod queue answers a report hours
-- later, a block takes effect immediately. Guideline 1.2 asks for both.
create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

alter table public.blocks enable row level security;

-- The blocker owns the row. The blocked user cannot read it: being blocked is
-- not something the client needs to know, and hiding it stops a block turning
-- into a signal to retaliate.
drop policy if exists "blocks_manage_own" on public.blocks;
create policy "blocks_manage_own" on public.blocks for all
  using (auth.uid() = blocker_id)
  with check (auth.uid() = blocker_id);

-- Hiding a blocked author's posts in RLS, not in the client. A permissive-only
-- design would let a client that skips the filter still read the posts; a
-- RESTRICTIVE policy is ANDed with the existing read policies, so the rows are
-- unreachable whatever the client asks for. It is a no-op while `blocks` is
-- empty, which is why it is safe to add to a live table.
drop policy if exists "posts_hide_blocked" on public.posts;
create policy "posts_hide_blocked" on public.posts as restrictive for select
  using (
    not exists (
      select 1 from public.blocks b
      where b.blocker_id = auth.uid() and b.blocked_id = public.posts.author_id
    )
  );

drop policy if exists "comments_hide_blocked" on public.comments;
create policy "comments_hide_blocked" on public.comments as restrictive for select
  using (
    not exists (
      select 1 from public.blocks b
      where b.blocker_id = auth.uid() and b.blocked_id = public.comments.author_id
    )
  );

-- ── 2. LIVE SESSIONS ──────────────────────────────────────────
create table if not exists public.live_sessions (
  id         uuid primary key default uuid_generate_v4(),
  host_id    uuid not null references public.profiles(id) on delete cascade,
  -- The Daily room name. Unique so one room maps to exactly one stream, which
  -- is what lets `daily-token` decide server side whether the caller is the host.
  room       text not null unique,
  title      text not null check (char_length(title) between 1 and 80),
  mode       text not null default 'video' check (mode in ('video', 'audio')),
  status     text not null default 'live' check (status in ('live', 'ended')),
  viewers    int not null default 0,
  started_at timestamptz not null default now(),
  ended_at   timestamptz
);

create index if not exists live_sessions_active_idx
  on public.live_sessions (status, started_at desc);

alter table public.live_sessions enable row level security;

-- Streams are public: anyone signed in can see what is live and join it.
drop policy if exists "live_sessions_read_all" on public.live_sessions;
create policy "live_sessions_read_all" on public.live_sessions for select using (true);

drop policy if exists "live_sessions_insert_own" on public.live_sessions;
create policy "live_sessions_insert_own" on public.live_sessions
  for insert with check (auth.uid() = host_id);

-- Only the host may update or end their own stream.
drop policy if exists "live_sessions_update_own" on public.live_sessions;
create policy "live_sessions_update_own" on public.live_sessions
  for update using (auth.uid() = host_id);

drop policy if exists "live_sessions_delete_own" on public.live_sessions;
create policy "live_sessions_delete_own" on public.live_sessions
  for delete using (auth.uid() = host_id);

-- Going live: one row per room, re-labelling a reused room rather than failing
-- on the unique constraint. Returns the room name so the client never has to
-- derive it (the slug lives in the edge function otherwise).
create or replace function public.start_live_session(
  p_title text,
  p_mode  text,
  p_room  text
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not_authenticated';
  end if;

  -- A room name that belongs to someone else must not be reusable: the client
  -- would then be handed a stream it cannot host, and the real host's room
  -- would be relabelled underneath them.
  if exists (select 1 from public.live_sessions where room = p_room and host_id <> me) then
    raise exception 'room_in_use';
  end if;

  insert into public.live_sessions (host_id, room, title, mode, status, started_at)
  values (me, p_room, coalesce(nullif(btrim(p_title), ''), 'Live'),
          case when p_mode = 'audio' then 'audio' else 'video' end, 'live', now())
  on conflict (room) do update
    set host_id    = excluded.host_id,
        title      = excluded.title,
        mode       = excluded.mode,
        status     = 'live',
        started_at = now(),
        ended_at   = null
    -- Reusing a room name that belongs to someone else would hijack their
    -- stream, so the update is only allowed for the original host.
    where public.live_sessions.host_id = me;
  return p_room;
end $$;

revoke all on function public.start_live_session(text, text, text) from public;
revoke all on function public.start_live_session(text, text, text) from anon;
grant execute on function public.start_live_session(text, text, text) to authenticated;

create or replace function public.end_live_session(p_room text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.live_sessions
     set status = 'ended', ended_at = now()
   where room = p_room and host_id = auth.uid();
end $$;

revoke all on function public.end_live_session(text) from public;
revoke all on function public.end_live_session(text) from anon;
grant execute on function public.end_live_session(text) to authenticated;

-- Realtime so the Watch tab updates when a stream starts or ends.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_sessions'
  ) then
    alter publication supabase_realtime add table public.live_sessions;
  end if;
end $$;

-- A stream left running because the app was killed would sit at the top of
-- Watch for ever. Anything older than 8 hours is treated as over; the room
-- itself also expires after 4h on Daily's side.
create or replace function public.expire_stale_live_sessions()
returns void language sql security definer set search_path = public as $$
  update public.live_sessions
     set status = 'ended', ended_at = coalesce(ended_at, now())
   where status = 'live' and started_at < now() - interval '8 hours';
$$;

revoke all on function public.expire_stale_live_sessions() from public;
revoke all on function public.expire_stale_live_sessions() from anon;
grant execute on function public.expire_stale_live_sessions() to authenticated;

-- ── 3. ACCOUNT DELETION ───────────────────────────────────────
-- Deleting the auth user is the whole job: `profiles.id` references
-- `auth.users on delete cascade`, and every table that stores user content
-- (posts, comments, likes, follows, bookmarks, conversations, messages,
-- notifications, businesses, communities, listings, reposts, premium_purchases,
-- reports) cascades from `profiles`. Rows are therefore removed in one
-- statement instead of a hand-written list that would drift from the schema.
--
-- The function runs as its owner (postgres) because the caller has no grant on
-- `auth`; the only row it can touch is the caller's own, taken from auth.uid()
-- rather than a parameter, so it cannot be pointed at another account.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not_authenticated';
  end if;

  -- Best effort: uploaded media is not referenced by a foreign key, so it would
  -- otherwise be orphaned in the storage buckets. A failure here must not stop
  -- the account deletion, so it is swallowed: an orphaned file is a much smaller
  -- problem than an account the user cannot remove.
  begin
    delete from storage.objects
     where bucket_id in ('avatars', 'covers', 'posts')
       and (storage.foldername(name))[1] = me::text;
  exception when others then
    null;
  end;

  delete from auth.users where id = me;
end $$;

revoke all on function public.delete_my_account() from public;
revoke all on function public.delete_my_account() from anon;
grant execute on function public.delete_my_account() to authenticated;

-- ── PostgREST schema cache ────────────────────────────────────
notify pgrst, 'reload schema';
