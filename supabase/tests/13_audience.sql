-- Audience is enforced, not just stored (migration 013).
--
-- Before 013 the read policy was `audience = 'public' or author_id = auth.uid()`,
-- so a 'followers' post was visible only to its author. This suite fails on that
-- version and passes after 013.
\set ON_ERROR_STOP on

begin;

-- Alice authors, Bob observes, Carol is used for the follow edge.
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

insert into public.posts (id, author_id, content, audience) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'public one',    'public'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'followers one', 'followers'),
  ('aaaaaaaa-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'private one',   'private');

-- Bob replies to the public post, Carol to the followers-only one. A comment
-- written by the reader is always readable (same rule as posts), so the
-- restricted reply has to come from someone else to prove anything.
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
insert into public.comments (id, post_id, author_id, text) values
  ('cccccccc-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'reply to public');

select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
insert into public.comments (id, post_id, author_id, text) values
  ('cccccccc-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000002', '33333333-3333-3333-3333-333333333333', 'carol reply to followers');

select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);

-- ── Bob does not follow Alice yet ─────────────────────────────
do $$
declare visible text;
begin
  select coalesce(string_agg(content, ',' order by content), '') into visible
  from public.posts where author_id = '11111111-1111-1111-1111-111111111111';

  if visible <> 'public one' then
    raise exception 'a non-follower saw % (expected only the public post)', visible;
  end if;
end $$;

do $$
declare n int;
begin
  select count(*) into n from public.comments
  where post_id = 'aaaaaaaa-0000-0000-0000-000000000002';
  if n <> 0 then
    raise exception 'a reply written by someone else is readable by a non-follower';
  end if;

  select count(*) into n from public.comments
  where post_id = 'aaaaaaaa-0000-0000-0000-000000000001';
  if n <> 1 then
    raise exception 'the reply to a public post is not readable';
  end if;
end $$;

-- Bob writes his own comment on the followers-only post. He cannot see the post,
-- but his own comment must still be readable to him (same rule as a post's
-- author seeing their own row).
insert into public.comments (post_id, author_id, text)
values ('aaaaaaaa-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', 'bob again');
do $$
begin
  if (select count(*) from public.comments where text = 'bob again') <> 1 then
    raise exception 'an author cannot read back their own comment';
  end if;
end $$;

-- ── Bob follows Alice ─────────────────────────────────────────
insert into public.follows (follower_id, followee_id)
values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111');

do $$
declare visible text;
begin
  select coalesce(string_agg(content, ',' order by content), '') into visible
  from public.posts where author_id = '11111111-1111-1111-1111-111111111111';

  if visible <> 'followers one,public one' then
    raise exception 'a follower saw % (expected the public and followers posts, never the private one)', visible;
  end if;
end $$;

do $$
begin
  -- Carol's reply and Bob's own, now that following grants access to the post.
  if (select count(*) from public.comments
      where post_id = 'aaaaaaaa-0000-0000-0000-000000000002') <> 2 then
    raise exception 'the replies to a followers-only post are not readable by a follower';
  end if;
end $$;

-- ── Unfollow takes it back ────────────────────────────────────
delete from public.follows
where follower_id = '22222222-2222-2222-2222-222222222222'
  and followee_id = '11111111-1111-1111-1111-111111111111';

do $$
begin
  if exists (select 1 from public.posts where content = 'followers one') then
    raise exception 'unfollowing did not revoke access';
  end if;
end $$;

-- ── The author sees everything of her own ─────────────────────
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
begin
  if (select count(*) from public.posts) <> 3 then
    raise exception 'the author cannot see all of her own posts';
  end if;
  if (select count(*) from public.comments) < 2 then
    raise exception 'the author cannot read the replies on her restricted posts';
  end if;
end $$;

-- ── Defaults ──────────────────────────────────────────────────
-- A post with no audience set is public, which is what the composer sends.
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
insert into public.posts (id, author_id, content)
values ('aaaaaaaa-0000-0000-0000-000000000004', '33333333-3333-3333-3333-333333333333', 'no audience');
do $$
begin
  if (select audience from public.posts where content = 'no audience') is distinct from 'public' then
    raise exception 'a post with no audience is not public by default';
  end if;
end $$;

reset role;
rollback;

\echo 'TESTS PASSED'
