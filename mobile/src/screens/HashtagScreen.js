import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { useApp } from '../context/AppContext';
import PostCard from '../components/PostCard';
import { theme as T } from '../theme';

// Matches the tag as a whole word, so "#cat" no longer also matches "#category"
// or "concatenate". The old filter used `includes()`, which did exactly that.
const tagPattern = (tag) => new RegExp(
  `(^|[^A-Za-z0-9_])${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`,
  'i',
);

export default function HashtagScreen({ route, navigation }) {
  const { tag } = route.params;
  const { state } = useApp();
  const usersById = Object.fromEntries((state.users || []).map(u => [u.id, u]));
  const [remote, setRemote] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // The feed only holds the newest posts, so a tag can look empty while posts
  // with it exist further back. Ask the server, then filter precisely.
  useEffect(() => {
    let alive = true;
    setLoading(true);
    (async () => {
      const needle = tag.replace(/^#/, '');
      const { data, error: err } = await supabase
        .from('posts')
        .select('*, author:profiles!author_id(*)')
        .ilike('content', `%${needle}%`)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(100);
      if (!alive) return;
      setError(err ? err.message : null);
      setRemote((data || []).map(p => ({ ...p, userId: p.author_id, ts: p.created_at })));
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [tag]);

  const posts = useMemo(() => {
    const re = tagPattern(tag.replace(/^#/, ''));
    const byId = new Map();
    // Local rows first so a just-posted item shows without a round trip.
    for (const p of [...(state.posts || []), ...remote]) {
      if (re.test(p.content || '')) byId.set(p.id, p);
    }
    return [...byId.values()].sort(
      (a, b) => new Date(b.created_at || b.ts) - new Date(a.created_at || a.ts),
    );
  }, [tag, remote, state.posts]);

  return (
    <SafeAreaView style={S.c} edges={['top']}>
      <View style={S.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={26} color={T.text} />
        </TouchableOpacity>
        <Text style={S.title}>{tag}</Text>
        <View style={{ width: 26 }} />
      </View>
      {loading && posts.length === 0 ? (
        <ActivityIndicator color={T.accent} style={{ marginTop: 40 }} />
      ) : (
        <FlatList
          data={posts}
          keyExtractor={i => i.id}
          ListHeaderComponent={posts.length ? (
            <Text style={S.count}>{posts.length} {posts.length === 1 ? 'post' : 'posts'}</Text>
          ) : null}
          renderItem={({ item }) => <PostCard post={item} user={usersById[item.userId]} />}
          ListEmptyComponent={
            <View style={S.emptyWrap}>
              <Ionicons name="pricetag-outline" size={40} color={T.muted} />
              <Text style={S.empty}>No posts with {tag} yet.</Text>
              {!!error && <Text style={S.err}>{error}</Text>}
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const S = StyleSheet.create({
  c: { flex: 1, backgroundColor: T.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1, borderBottomColor: T.divider },
  title: { color: T.link, fontSize: 18, fontWeight: '800' },
  count: { color: T.muted, fontSize: 12, paddingHorizontal: 16, paddingVertical: 10 },
  emptyWrap: { padding: 60, alignItems: 'center', gap: 10 },
  empty: { color: T.muted, textAlign: 'center' },
  err: { color: T.danger, fontSize: 12, textAlign: 'center' },
});
