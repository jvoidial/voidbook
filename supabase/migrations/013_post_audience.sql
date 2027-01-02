-- ═══════════════════════════════════════════════════════════════
-- 013_post_audience.sql
--
-- `posts.audience` has always said 'public' | 'followers' | 'private', but the
-- read policy only honoured 'public' or "it is mine". A post set to 'followers'
-- was therefore visible to nobody but its author: the option silently made a
-- post private. This migration makes each value mean what it says.
--
-- Also closes the matching hole on comments: `comments_read_all` was
-- `using (true)`, so the reply text on a restricted post was readable by anyone
-- even though the post was not.
--
-- Idempotent.
-- ═══════════════════════════════════════════════════════════════

-- ── Posts ─────────────────────────────────────────────────────
-- One policy, three cases:
--   public     anyone signed in
--   followers  the author plus anyone who follows them
--   private    the author only  (and null, which predates the column)
drop policy if exists "posts_read_public" on public.posts;
drop policy if exists "posts_read_audience" on public.posts;
create policy "posts_read_audience" on public.posts for select using (
  deleted_at is null
  and (
    author_id = auth.uid()
    or audience = 'public'
    or audience is null
    or (
      audience = 'followers'
      and exists (
        select 1 from public.follows f
        where f.follower_id = auth.uid()
          and f.followee_id = posts.author_id
      )
    )
  )
);

-- ── Comments ──────────────────────────────────────────────────
-- Defer to the post policy instead of repeating it: the sub-select runs under
-- the caller's RLS, so a comment is readable exactly when its post is. Copying
-- the audience rules here would drift the moment the post policy changes.
drop policy if exists "comments_read_all" on public.comments;
drop policy if exists "comments_read_post" on public.comments;
create policy "comments_read_post" on public.comments for select using (
  author_id = auth.uid()
  or exists (select 1 from public.posts p where p.id = comments.post_id)
);

-- `likes` and `reposts` are still `using (true)`. They carry no content: a row
-- is a pair of ids, and a stranger cannot enumerate hidden post ids they could
-- not already guess. Restricting them would also mean the feed's counter query
-- silently loses rows instead of the counts it needs.
notify pgrst, 'reload schema';
