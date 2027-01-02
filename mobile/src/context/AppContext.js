import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase, backendConfigured, explainError } from '../lib/supabase';
import { useAuth } from './AuthContext';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// Rows come back in snake_case; the screens consume the shapes below.
const mapComment = (c) => ({ ...c, userId: c.author_id, ts: c.created_at });
const mapMessage = (m) => ({ ...m, from: m.sender_id, ts: m.created_at });
const mapNotification = (n) => ({ ...n, userId: n.actor_id, type: n.kind, ts: n.created_at });

const mapConversation = (c, me) => ({
  id: c.id,
  withUserId: c.user_a === me ? c.user_b : c.user_a,
  messages: (c.messages || []).map(mapMessage)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
});

// A live stream row carries its host so the Watch tab can render a name without
// depending on the profiles page window.
const mapLive = (l) => ({
  id: l.id,
  room: l.room,
  title: l.title,
  mode: l.mode,
  status: l.status,
  hostId: l.host_id,
  host: l.host || null,
  startedAt: l.started_at,
  ts: l.started_at
});

const NO_BACKEND = 'This build has no Supabase configuration, so there is nothing to load. '
  + 'Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY and rebuild.';

const EMPTY = {
  users: [], profiles: {}, posts: [], follows: [], bookmarks: [], myLikes: [], myReposts: [],
  conversations: [], notifications: [], live: [], blocked: [],
  loadError: backendConfigured ? null : NO_BACKEND,
};

// Raised by the SECURITY DEFINER RPCs in migration 011. Postgres surfaces the
// `raise exception` text verbatim, which is safe but not something to show a
// user, so the known cases are translated and anything else falls through.
const RPC_MESSAGES = {
  target_not_found: 'That content no longer exists.',
  cannot_report_self: 'You cannot report yourself.',
  room_in_use: 'That stream name is already live. Try again.',
  stream_ended: 'That stream has ended.',
  not_authenticated: 'Please sign in again.',
  invalid_target_kind: 'That cannot be reported.',
};

function friendlyRpcError(error) {
  const raw = error?.message || 'Something went wrong.';
  const key = Object.keys(RPC_MESSAGES).find(k => raw.includes(k));
  return key ? RPC_MESSAGES[key] : raw;
}

// Daily room names must be URL-safe, and a reused name would collide with the
// `live_sessions.room` unique key, so every stream gets its own suffix.
function liveRoomName(title, me) {
  const base = (title || 'live')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const who = (me || '').replace(/-/g, '').slice(0, 8);
  const salt = Math.random().toString(36).slice(2, 6);
  return `${base || 'live'}-${who}-${salt}`;
}

function normalizePosts(posts, comments, likes, reposts, me) {
  const byPost = {};
  for (const c of comments) (byPost[c.post_id] ||= []).push(mapComment(c));

  const counts = {};
  const mine = [];
  for (const l of likes) {
    counts[l.post_id] = (counts[l.post_id] || 0) + 1;
    if (l.user_id === me) mine.push(l.post_id);
  }

  // `posts.shares` is a trigger-maintained counter, but the source of truth is
  // the reposts table, so count from there the same way we do for likes.
  const repostCounts = {};
  const myReposts = [];
  for (const r of reposts) {
    repostCounts[r.post_id] = (repostCounts[r.post_id] || 0) + 1;
    if (r.user_id === me) myReposts.push(r.post_id);
  }

  return {
    posts: posts.map(p => ({
      ...p,
      userId: p.author_id,
      author: p.author || null,
      ts: p.created_at,
      likes: counts[p.id] || 0,
      shares: repostCounts[p.id] || 0,
      comments: byPost[p.id] || []
    })),
    myLikes: mine,
    myReposts
  };
}

export function AppProvider({ children }) {
  const { user } = useAuth();
  const me = user?.id;
  const [state, setState] = useState(EMPTY);
  const [ready, setReady] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Merge a raw `comments` row into its post. Idempotent, so the global
  // subscription and a post-scoped one can both feed it without duplicating.
  const ingestComment = (c) => setState(s => ({
    ...s,
    posts: s.posts.map(p => p.id === c.post_id
      ? { ...p, comments: p.comments.some(x => x.id === c.id) ? p.comments : [...p.comments, mapComment(c)] }
      : p)
  }));

  // A pull-to-refresh has to re-run this, so it lives in a callback rather than
  // inside the effect. `gen` replaces the effect's `alive` flag: a slow response
  // from an earlier load must not overwrite a newer one.
  const gen = useRef(0);
  const load = useCallback(async () => {
    if (!me) { setState(EMPTY); setReady(true); return; }
    const mine = ++gen.current;
    try {
      const [profiles, posts, follows, bookmarks, convos, notifs, comments, likes, reposts, live, blocks] = await Promise.all([
        supabase.from('profiles').select('*').limit(500),
        // Soft-deleted posts are hidden by the `posts_read_public` policy for
        // other users, but the author's own policy lets them through, so
        // filter explicitly or your deleted posts linger in your feed.
        // Embed the author so a post's name never depends on the author being
        // inside the `profiles` page window; without this, an author outside it
        // renders as "Unknown". The `!author_id` hint is required: PostgREST
        // also sees a posts↔profiles path through the likes/bookmarks/reposts
        // join tables and refuses the embed as ambiguous without it.
        supabase.from('posts').select('*, author:profiles!author_id(*)').is('deleted_at', null).order('created_at', { ascending: false }).limit(100),
        supabase.from('follows').select('*'),
        supabase.from('bookmarks').select('*').eq('user_id', me),
        supabase.from('conversations').select('*, messages(*)').or(`user_a.eq.${me},user_b.eq.${me}`),
        supabase.from('notifications').select('*').eq('user_id', me).order('created_at', { ascending: false }).limit(50),
        supabase.from('comments').select('*').order('created_at', { ascending: true }).limit(1000),
        supabase.from('likes').select('*'),
        supabase.from('reposts').select('*'),
        // Live streams are public, so the Watch tab can show anyone's. The
        // `!host_id` hint is required for the same reason as the post author
        // embed: profiles is reachable from live_sessions more than one way
        // once other tables reference it.
        supabase.from('live_sessions').select('*, host:profiles!host_id(*)').eq('status', 'live').order('started_at', { ascending: false }).limit(50),
        // Only this user's own blocks are readable, so the list is exactly the
        // set of authors whose posts must be hidden locally as well.
        supabase.from('blocks').select('blocked_id')
      ]);
      if (mine !== gen.current) return;

      // A rejected query yields `{ data: null, error }` rather than throwing, so
      // without this the failure is invisible: profiles come back empty (every
      // author renders as "Unknown") and Messages looks like it simply has no
      // conversations. Surface the first failure instead of guessing later.
      // Only the tables every screen needs are fatal. `live_sessions` and
      // `blocks` arrive in migration 011, and a project that has not run it yet
      // should lose the Watch tab and blocking — not the whole timeline.
      const failed = [['profiles', profiles], ['posts', posts], ['follows', follows],
        ['bookmarks', bookmarks], ['conversations', convos], ['notifications', notifs],
        ['comments', comments], ['likes', likes], ['reposts', reposts]]
        .find(([, r]) => r?.error);
      for (const [name, result] of [['live', live], ['blocks', blocks]]) {
        if (result?.error) console.warn(`[sqawk] optional table ${name} unavailable:`, result.error.message);
      }
      // This used to be a console.warn, so a rejected key rendered as "No posts
      // yet" for every user and there was nothing on screen to say why.
      const failure = failed ? explainError(failed[1].error, failed[0]) : null;
      if (failure) console.warn(`[sqawk] ${failed[0]} load failed:`, failed[1].error.message);

      const profileRows = profiles.data || [];
      const { posts: feed, myLikes, myReposts } = normalizePosts(posts.data || [], comments.data || [], likes.data || [], reposts.data || [], me);

      setState({
        ...EMPTY,
        loadError: failure,
        users: profileRows,
        profiles: Object.fromEntries(profileRows.map(p => [p.id, p])),
        posts: feed,
        follows: follows.data || [],
        bookmarks: (bookmarks.data || []).map(b => b.post_id),
        myLikes,
        myReposts,
        conversations: (convos.data || []).map(c => mapConversation(c, me)),
        notifications: (notifs.data || []).map(mapNotification),
        live: (live.data || []).map(mapLive),
        blocked: (blocks.data || []).map(b => b.blocked_id)
      });
    } catch (e) {
      // Do not swallow this: an empty feed that is really a failed load is
      // indistinguishable from "no posts", so surface it to the UI.
      console.warn('[sqawk] load failed:', e?.message || e);
      if (mine === gen.current) setState(s => ({ ...s, loadError: explainError(e) }));
    } finally {
      if (mine === gen.current) setReady(true);
    }
  }, [me]);

  useEffect(() => {
    load();
    return () => { gen.current++; };
  }, [load]);

  useEffect(() => {
    if (!me) return;
    const sub = supabase.channel('sqawk-rt')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'posts' }, ({ new: p }) =>
        // Guard deleted_at: the author's own RLS policy still delivers their
        // soft-deleted rows over Realtime.
        // Realtime delivery is filtered by RLS, but a block that lands while the
        // socket holds a subscription is cheapest to honour here than to chase.
        (p.deleted_at) ? undefined : setState(s => (s.blocked.includes(p.author_id) || s.posts.some(x => x.id === p.id)) ? s : {
          ...s,
          posts: [{ ...p, userId: p.author_id, author: s.profiles[p.author_id] || null,
            ts: p.created_at, likes: 0, comments: [] }, ...s.posts]
        }))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'posts' }, ({ new: p }) =>
        setState(s => ({
          ...s,
          // A post that was just soft-deleted must leave the feed, not merge.
          // Merge only the columns the row actually owns: `likes`, `shares` and
          // `comments` are client-derived (counted from their own tables), and
          // `posts.likes`/`posts.shares` are stale columns, so spreading the
          // whole row here would clobber the real counts with 0.
          posts: p.deleted_at
            ? s.posts.filter(x => x.id !== p.id)
            : s.posts.map(x => x.id === p.id ? {
                ...x,
                content: p.content, media_url: p.media_url, media_type: p.media_type,
                audience: p.audience, edited_at: p.edited_at, deleted_at: p.deleted_at
              } : x)
        })))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'comments' }, ({ new: c }) =>
        ingestComment(c))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async ({ new: m }) => {
        // The recipient may not have this conversation in state yet: Realtime only
        // gives us the message row, not the conversation that owns it, and a brand
        // new chat has never been loaded. Without fetching it here the message is
        // silently dropped until the next full reload.
        if (stateRef.current.conversations.some(c => c.id === m.conversation_id)) {
          setState(s => ({ ...s, conversations: s.conversations.map(c => c.id === m.conversation_id
            ? { ...c, messages: c.messages.some(x => x.id === m.id) ? c.messages : [...c.messages, mapMessage(m)] }
            : c) }));
          return;
        }
        // Not a participant (RLS would return nothing) or the fetch fails: skip.
        const { data, error } = await supabase.from('conversations')
          .select('*, messages(*)').eq('id', m.conversation_id).maybeSingle();
        if (error || !data) return;
        setState(s => s.conversations.some(c => c.id === data.id)
          ? s
          : { ...s, conversations: [mapConversation(data, me), ...s.conversations] });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, ({ new: n }) =>
        setState(s => s.notifications.some(x => x.id === n.id) ? s : {
          ...s, notifications: [mapNotification(n), ...s.notifications]
        }))
      // A stream starting or ending must show up in the Watch tab without a
      // pull-to-refresh, and an `ended` row must leave the list rather than sit
      // there inviting taps that fail with `stream_ended`.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_sessions' }, ({ new: l }) => {
        if (!l?.id) return;
        setState(s => {
          const without = s.live.filter(x => x.id !== l.id);
          if (l.status !== 'live') return { ...s, live: without };
          // Keep the host profile we already resolved; the change payload has
          // only the row, so an embed is not included.
          const host = s.profiles[l.host_id] || s.live.find(x => x.id === l.id)?.host || null;
          return { ...s, live: [mapLive({ ...l, host }), ...without]
            .sort((a, b) => new Date(b.started_at) - new Date(a.started_at)) };
        });
      })
      .subscribe();
    return () => { supabase.removeChannel(sub); };
  }, [me]);

  const patchPost = (id, patch) =>
    setState(s => ({ ...s, posts: s.posts.map(p => p.id === id ? { ...p, ...patch } : p) }));

  const api = {
    state, ready, ingestComment,
    // Re-runs the initial load; this is what pull-to-refresh calls.
    refresh: load,

    addPost: async (content, mediaUrl, mediaType, audience) => {
      // Select the author alongside the row so the new post renders with a name
      // immediately, rather than waiting for a reload to resolve the profile.
      // `audience` is enforced by RLS (migration 013), not just displayed.
      const { data, error } = await supabase.from('posts')
        .insert({
          content: content || '',
          author_id: me,
          media_url: mediaUrl || null,
          media_type: mediaType || null,
          audience: audience || 'public',
        })
        .select('*, author:profiles!author_id(*)').single();
      if (error) throw error;
      setState(s => s.posts.some(p => p.id === data.id) ? s : {
        ...s, posts: [{ ...data, userId: data.author_id, author: data.author || null,
          ts: data.created_at, likes: 0, comments: [] }, ...s.posts]
      });
    },

    deletePost: async (id) => {
      const removed = stateRef.current.posts.find(p => p.id === id);
      setState(s => ({ ...s, posts: s.posts.filter(p => p.id !== id) }));
      const { error } = await supabase.from('posts')
        .update({ deleted_at: new Date().toISOString() }).eq('id', id);
      if (error) {
        // Put the post back where it was so the UI does not lie about a failed
        // delete; re-sort because posts are newest-first.
        if (removed) setState(s => ({ ...s, posts: [removed, ...s.posts]
          .sort((a, b) => new Date(b.created_at || b.ts) - new Date(a.created_at || a.ts)) }));
        throw error;
      }
    },

    editPost: async (id, content) => {
      const edited_at = new Date().toISOString();
      const prev = stateRef.current.posts.find(p => p.id === id);
      patchPost(id, { content, edited_at });
      const { error } = await supabase.from('posts').update({ content, edited_at }).eq('id', id);
      if (error) { patchPost(id, { content: prev?.content, edited_at: prev?.edited_at }); throw error; }
    },

    // Optimistic toggle: like/unlike backed by the `likes` join table.
    likePost: async (id) => {
      const liked = stateRef.current.myLikes.includes(id);
      setState(s => ({
        ...s,
        myLikes: liked ? s.myLikes.filter(x => x !== id) : [id, ...s.myLikes],
        posts: s.posts.map(p => p.id === id ? { ...p, likes: Math.max(0, (p.likes || 0) + (liked ? -1 : 1)) } : p)
      }));
      const { error } = liked
        ? await supabase.from('likes').delete().eq('user_id', me).eq('post_id', id)
        : await supabase.from('likes').insert({ post_id: id, user_id: me });
      if (error) {
        setState(s => ({
          ...s,
          myLikes: liked ? [id, ...s.myLikes] : s.myLikes.filter(x => x !== id),
          posts: s.posts.map(p => p.id === id ? { ...p, likes: Math.max(0, (p.likes || 0) + (liked ? 1 : -1)) } : p)
        }));
        throw error;
      }
    },

    // Echo is a per-user toggle backed by the `reposts` table, the same shape as
    // `likes`. It must NOT update `posts.shares` directly: `posts_update_self`
    // only lets the author write a post row, so reposting someone else's post
    // would be rejected by RLS. A DB trigger keeps `posts.shares` in step.
    sharePost: async (id) => {
      const shared = stateRef.current.myReposts.includes(id);
      const prevShares = stateRef.current.posts.find(p => p.id === id)?.shares || 0;
      setState(s => ({
        ...s,
        myReposts: shared ? s.myReposts.filter(x => x !== id) : [id, ...s.myReposts],
        posts: s.posts.map(p => p.id === id
          ? { ...p, shares: Math.max(0, (p.shares || 0) + (shared ? -1 : 1)) } : p)
      }));
      const { error } = shared
        ? await supabase.from('reposts').delete().eq('user_id', me).eq('post_id', id)
        : await supabase.from('reposts').insert({ user_id: me, post_id: id });
      if (error) {
        setState(s => ({
          ...s,
          myReposts: shared ? [id, ...s.myReposts] : s.myReposts.filter(x => x !== id),
          posts: s.posts.map(p => p.id === id ? { ...p, shares: prevShares } : p)
        }));
        throw error;
      }
    },

    addComment: async (id, text) => {
      // Optimistic: render the comment at once, then reconcile with the row the
      // server returns. The temp id is swapped for the real one so the Realtime
      // echo of that same row dedupes instead of doubling.
      const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const optimistic = { id: tempId, post_id: id, author_id: me, text, created_at: new Date().toISOString() };
      setState(s => ({ ...s, posts: s.posts.map(p => p.id === id
        ? { ...p, comments: [...p.comments, mapComment(optimistic)] } : p) }));

      const { data, error } = await supabase.from('comments')
        .insert({ post_id: id, author_id: me, text })
        .select('*').single();
      if (error) {
        setState(s => ({ ...s, posts: s.posts.map(p => p.id === id
          ? { ...p, comments: p.comments.filter(c => c.id !== tempId) } : p) }));
        throw error;
      }
      setState(s => ({ ...s, posts: s.posts.map(p => p.id === id
        ? { ...p, comments: p.comments.some(x => x.id === data.id)
            ? p.comments.filter(c => c.id !== tempId)
            : p.comments.map(c => c.id === tempId ? mapComment(data) : c) }
        : p) }));
    },

    // Deleting a reply is its own action: `comments_delete_own` allows it, and
    // leaving a reply with no way to remove it is the kind of gap that makes a
    // thread feel unfinished.
    deleteComment: async (postId, commentId) => {
      const prev = stateRef.current.posts.find(p => p.id === postId)?.comments || [];
      setState(s => ({ ...s, posts: s.posts.map(p => p.id === postId
        ? { ...p, comments: p.comments.filter(c => c.id !== commentId) } : p) }));
      const { error } = await supabase.from('comments').delete().eq('id', commentId);
      if (error) {
        setState(s => ({ ...s, posts: s.posts.map(p => p.id === postId
          ? { ...p, comments: prev } : p) }));
        throw error;
      }
    },

    toggleBookmark: async (postId) => {
      const has = stateRef.current.bookmarks.includes(postId);
      setState(s => ({ ...s, bookmarks: has ? s.bookmarks.filter(b => b !== postId) : [postId, ...s.bookmarks] }));
      const { error } = has
        ? await supabase.from('bookmarks').delete().eq('user_id', me).eq('post_id', postId)
        : await supabase.from('bookmarks').insert({ user_id: me, post_id: postId });
      if (error) {
        setState(s => ({ ...s, bookmarks: has ? [postId, ...s.bookmarks] : s.bookmarks.filter(b => b !== postId) }));
        throw error;
      }
    },

    toggleFollow: async (userId) => {
      const following = stateRef.current.follows.some(x => x.follower_id === me && x.followee_id === userId);
      setState(s => ({ ...s, follows: following
        ? s.follows.filter(x => !(x.follower_id === me && x.followee_id === userId))
        : [...s.follows, { follower_id: me, followee_id: userId }] }));
      const { error } = following
        ? await supabase.from('follows').delete().eq('follower_id', me).eq('followee_id', userId)
        : await supabase.from('follows').insert({ follower_id: me, followee_id: userId });
      if (error) {
        setState(s => ({ ...s, follows: following
          ? [...s.follows, { follower_id: me, followee_id: userId }]
          : s.follows.filter(x => !(x.follower_id === me && x.followee_id === userId)) }));
        throw error;
      }
    },

    sendMessage: async (convId, text) => {
      const { data, error } = await supabase.from('messages')
        .insert({ conversation_id: convId, sender_id: me, text })
        .select('*').single();
      if (error) throw error;
      setState(s => ({ ...s, conversations: s.conversations.map(c => c.id === convId
        ? { ...c, messages: c.messages.some(x => x.id === data.id) ? c.messages : [...c.messages, mapMessage(data)] }
        : c) }));
    },

    createConversation: async (otherId) => {
      const [a, b] = me < otherId ? [me, otherId] : [otherId, me];
      const { data, error } = await supabase.from('conversations')
        .upsert({ user_a: a, user_b: b }, { onConflict: 'user_a,user_b' })
        .select().single();
      if (error) throw error;
      if (!stateRef.current.conversations.some(c => c.id === data.id)) {
        setState(s => ({ ...s, conversations: [
          { id: data.id, withUserId: otherId, messages: [] }, ...s.conversations] }));
      }
      return data.id;
    },

    markConversationRead: async (convId) => {
      setState(s => ({ ...s, conversations: s.conversations.map(c =>
        c.id === convId ? { ...c, messages: c.messages.map(m => ({ ...m, read: true })) } : c) }));
      await supabase.from('messages').update({ read: true })
        .eq('conversation_id', convId).neq('sender_id', me);
    },

    markNotificationRead: async (id) => {
      setState(s => ({ ...s, notifications: s.notifications.map(n => n.id === id ? { ...n, read: true } : n) }));
      await supabase.from('notifications').update({ read: true }).eq('id', id);
    },

    clearNotifications: async () => {
      setState(s => ({ ...s, notifications: [] }));
      await supabase.from('notifications').delete().eq('user_id', me);
    },

    // Files a moderation report. The RPC attributes it to the caller and rejects
    // a target that does not exist, so nothing here can be spoofed. Returns
    // false when the user had already reported this target.
    reportItem: async (targetKind, targetId, reason = 'other', details = null) => {
      const { data, error } = await supabase.rpc('report_content', {
        p_target_kind: targetKind,
        p_target_id: targetId,
        p_reason: reason,
        p_details: details,
      });
      if (error) throw new Error(friendlyRpcError(error));
      return data === true;
    },

    // Publishing a stream registers it first, so the Watch tab has something to
    // list. The returned room name is what LiveRoomScreen joins.
    startLive: async (title, mode) => {
      const room = liveRoomName(title, me);
      const { error } = await supabase.rpc('start_live_session', {
        p_title: title, p_mode: mode, p_room: room
      });
      if (error) throw new Error(friendlyRpcError(error));
      return room;
    },

    endLive: async (room) => {
      const { error } = await supabase.rpc('end_live_session', { p_room: room });
      if (error) throw new Error(friendlyRpcError(error));
    },

    // Blocking hides the user's posts and comments in the database (a
    // restrictive RLS policy), so it applies instantly and everywhere. The local
    // list lets the UI drop them without a refetch.
    blockUser: async (userId) => {
      if (userId === me) throw new Error('You cannot block yourself.');
      const { error } = await supabase.from('blocks')
        .insert({ blocker_id: me, blocked_id: userId });
      // A double tap hits the primary key rather than creating a second row.
      if (error && error.code !== '23505') throw new Error(error.message);
      setState(s => ({
        ...s,
        blocked: s.blocked.includes(userId) ? s.blocked : [...s.blocked, userId],
        posts: s.posts.filter(p => p.userId !== userId),
        follows: s.follows.filter(f => !(f.follower_id === me && f.followee_id === userId)),
      }));
      // Blocking implies unfollowing. The reverse edge (their follow of me) is
      // not ours to delete: `follows_delete` only matches rows we own.
      await supabase.from('follows').delete().eq('follower_id', me).eq('followee_id', userId);
    },

    unblockUser: async (userId) => {
      const { error } = await supabase.from('blocks')
        .delete().eq('blocker_id', me).eq('blocked_id', userId);
      if (error) throw new Error(error.message);
      setState(s => ({ ...s, blocked: s.blocked.filter(id => id !== userId) }));
      // Their posts return on the next load; nothing local can resurrect them.
    },

    // Irreversible. The RPC deletes the auth user, which cascades to the profile
    // and every row that belongs to it.
    deleteAccount: async () => {
      const { error } = await supabase.rpc('delete_my_account');
      if (error) throw new Error(friendlyRpcError(error));
    }
  };

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
