import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Image, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import BlueCheck from './BlueCheck';
import ReportSheet from './ReportSheet';
import EditPostModal from './EditPostModal';
import RichText from './RichText';
import { theme as T } from '../theme';

export default function PostCard({ post, user }) {
  const nav = useNavigation();
  const [reporting, setReporting] = useState(false);
  const [editing, setEditing] = useState(false);
  const { user: me } = useAuth();
  const { state, likePost, sharePost, toggleBookmark, deletePost } = useApp();
  // Prefer the joined profile row, but fall back to the author embedded in the
  // post itself so a name is shown even if the profile list is incomplete.
  const author = user || post.author || null;
  const displayName = author?.name || 'Unknown';
  const handle = (author?.handle || '').replace('@', '');
  const mins = Math.floor((Date.now() - new Date(post.created_at || post.ts).getTime()) / 60000);
  const timeLabel = mins < 1 ? 'now' : mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.floor(mins/60)}h` : `${Math.floor(mins/1440)}d`;
  const bookmarked = (state.bookmarks || []).includes(post.id);
  const liked = (state.myLikes || []).includes(post.id);
  const echoed = (state.myReposts || []).includes(post.id);
  const isMine = me?.id === post.userId;

  // These actions now reject on failure (AppContext rolls back and throws), so
  // every fire-and-forget call needs a catch or it becomes an unhandled
  // rejection. Surface the failure instead of letting the UI silently disagree
  // with the server.
  const run = (fn, title) => Promise.resolve().then(fn).catch(e =>
    Alert.alert(title, e?.message || 'Please check your connection.'));

  // Report is only offered for someone else's post: `report_content()` rejects
  // reporting yourself, so showing it on your own post could only produce an
  // error, and the delete path sits in the same slot.
  const openMenu = () => Alert.alert('Post options', '', [
    {
      text: echoed ? 'Undo echo' : 'Echo',
      onPress: () => run(() => sharePost(post.id), 'Could not echo'),
    },
    ...(isMine ? [{ text: 'Edit', onPress: () => setEditing(true) }] : []),
    isMine
      ? { text: 'Delete', style: 'destructive', onPress: () => Alert.alert('Delete post?', 'This cannot be undone.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: () => run(() => deletePost(post.id), 'Could not delete post') },
        ]) }
      : { text: 'Report', style: 'destructive', onPress: () => setReporting(true) },
    { text: 'Cancel', style: 'cancel' },
  ]);

  return (
    <>
    <TouchableOpacity activeOpacity={0.9} onPress={() => nav.push('PostDetail', { postId: post.id })} style={S.card}>
      <TouchableOpacity onPress={() => nav.push('UserProfile', { userId: post.userId })}>
        <View style={S.av}>
          {author?.avatar_url
            ? <Image source={{ uri: author.avatar_url }} style={S.avImg} />
            : <Text style={S.avT}>{displayName[0]?.toUpperCase()}</Text>}
        </View>
      </TouchableOpacity>

      <View style={S.contentWrap}>
        <View style={S.head}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 }}>
            <Text style={S.nm} numberOfLines={1}>{displayName}</Text>
            <BlueCheck user={user} size={15} />
            <Text style={S.hd} numberOfLines={1}>@{handle} · {timeLabel}</Text>
          </View>
          <TouchableOpacity onPress={openMenu} hitSlop={8}>
            <Ionicons name="ellipsis-horizontal" size={16} color={T.muted} />
          </TouchableOpacity>
        </View>

        {!!post.content && (
          <RichText style={S.ct} linkStyle={S.link}>{post.content}</RichText>
        )}
        {!!post.edited_at && <Text style={S.edited}>edited</Text>}

        {post.media_url && post.media_type === 'image' && (
          <Image source={{ uri: post.media_url }} style={S.media} resizeMode="cover" />
        )}

        <View style={S.bar}>
          <TouchableOpacity style={S.b} onPress={() => nav.push('PostDetail', { postId: post.id })}>
            <Ionicons name="chatbubble-outline" size={18} color={T.muted} />
            <Text style={S.bt}>{(post.comments||[]).length}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={S.b} onPress={() => run(() => sharePost(post.id), 'Could not echo')}>
            <Ionicons name="repeat-outline" size={20} color={echoed ? T.link : T.muted} />
            <Text style={[S.bt, echoed && { color: T.link }]}>{post.shares || 0}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={S.b} onPress={() => run(() => likePost(post.id), 'Could not like')}>
            <Ionicons name={liked ? 'heart' : 'heart-outline'} size={18} color={liked ? T.danger : T.muted} />
            <Text style={[S.bt, liked && { color: T.danger }]}>{post.likes || 0}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={S.b} onPress={() => run(() => toggleBookmark(post.id), 'Could not save')}>
            <Ionicons name={bookmarked ? "bookmark" : "bookmark-outline"} size={18} color={bookmarked ? T.link : T.muted} />
          </TouchableOpacity>
        </View>
      </View>
    </TouchableOpacity>

    <ReportSheet
      visible={reporting}
      onClose={() => setReporting(false)}
      targetKind="post"
      targetId={post.id}
    />
    <EditPostModal post={post} visible={editing} onClose={() => setEditing(false)} />
    </>
  );
}

const S = StyleSheet.create({
  card: { flexDirection: 'row', backgroundColor: T.bg, paddingHorizontal: 16, paddingTop: 12, borderBottomWidth: 1, borderBottomColor: T.divider },
  av: { width: 40, height: 40, borderRadius: 20, backgroundColor: T.surface, alignItems: 'center', justifyContent: 'center', marginRight: 12, overflow: 'hidden' },
  avImg: { width: '100%', height: '100%' },
  avT: { color: T.text, fontWeight: 'bold', fontSize: 16 },
  contentWrap: { flex: 1, paddingBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: 2 },
  nm: { color: T.text, fontWeight: '700', fontSize: 15 },
  hd: { color: T.muted, fontSize: 15 },
  ct: { color: T.text, fontSize: 15, lineHeight: 20, marginTop: 2, marginBottom: 8 },
  link: { color: T.link, fontWeight: '600' },
  edited: { color: T.muted, fontSize: 11, marginTop: -6, marginBottom: 8 },
  media: { width: '100%', height: 200, borderRadius: 16, marginTop: 4, marginBottom: 8, borderWidth: 1, borderColor: T.border },
  bar: { flexDirection: 'row', justifyContent: 'space-between', paddingRight: 32, marginTop: 4 },
  b: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bt: { color: T.muted, fontSize: 13 }
});
