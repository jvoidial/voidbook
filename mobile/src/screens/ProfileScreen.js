import React, { useState } from 'react';
import { View, Text, FlatList, StyleSheet, TouchableOpacity, Modal, TextInput, Alert, Image, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { pickImage, takePhoto, uploadMedia } from '../lib/media';
import PostCard from '../components/PostCard';
import BlueCheck from '../components/BlueCheck';
import PremiumModal from '../components/PremiumModal';
import { theme as T } from '../theme';

export default function ProfileScreen() {
  const nav = useNavigation();
  const { user, profile: myProfile, updateProfile, uploadAvatar, uploadCover } = useAuth();
  const { state, ready } = useApp();
  const [edit, setEdit] = useState(false);
  const [premium, setPremium] = useState(false);
  const [tab, setTab]   = useState('posts');
  const [busy, setBusy] = useState(false);
  // Always seeded from the live profile when the edit modal opens; start empty
  // rather than reading the auth user, which has no name/handle/bio.
  const [form, setForm] = useState({ name: '', handle: '', bio: '' });

  // AuthContext.profile is refreshed after any profile write; fall back to the
  // list row, then the auth metadata, so the header is never blank.
  const me = myProfile || state.profiles?.[user?.id] || user || {};
  const mine = (state.posts || []).filter(p => p.userId === user?.id);
  const saved = (state.posts || []).filter(p => (state.bookmarks || []).includes(p.id));
  const usersById = Object.fromEntries((state.users || []).map(u => [u.id, u]));
  const followerCount = (state.follows || []).filter(f => f.followee_id === user?.id).length;
  const followingCount = (state.follows || []).filter(f => f.follower_id === user?.id).length;

  const changeAvatar = async () => {
    const run = async (picker) => {
      try {
        setBusy(true);
        const asset = await picker();
        if (!asset) return;
        const url = await uploadMedia(asset, 'avatar', user.id);
        await uploadAvatar(url);
        Alert.alert('Done', 'Profile picture updated');
      } catch (e) { Alert.alert('Error', e.message); }
      finally { setBusy(false); }
    };
    Alert.alert('Change profile picture', '', [
      { text: 'Take photo', onPress: () => run(takePhoto) },
      { text: 'Choose from library', onPress: () => run(pickImage) },
      { text: 'Cancel', style: 'cancel' }
    ]);
  };

  const changeCover = async () => {
    try {
      setBusy(true);
      const asset = await pickImage({ allowsEditing: true, quality: 0.8 });
      if (!asset) return;
      const url = await uploadMedia(asset, 'cover', user.id);
      await uploadCover(url);
    } catch (e) { Alert.alert('Error', e.message); }
    finally { setBusy(false); }
  };

  const save = async () => {
    if (!form.name.trim()) return Alert.alert('Name required');
    try { setBusy(true); await updateProfile(form); setEdit(false); }
    catch (e) { Alert.alert('Error', e.message); }
    finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={S.c} edges={['top']}>
      <View style={S.topBar}>
        <Text style={S.topTitle}>{me.name || user?.name}</Text>
        <View style={{ flexDirection: 'row', gap: 14 }}>
          <TouchableOpacity onPress={() => nav.push('Saved')}>
            <Ionicons name="bookmark-outline" size={22} color={T.text} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { setForm({ name: me.name || '', handle: me.handle || '', bio: me.bio || '' }); setEdit(true); }}>
            <Ionicons name="create-outline" size={22} color={T.text} />
          </TouchableOpacity>
        </View>
      </View>

      {!ready ? (
        <ActivityIndicator color={T.accent} style={{ marginTop: 40 }} />
      ) : (
      <FlatList
        data={tab === 'posts' ? mine : saved}
        keyExtractor={i => i.id}
        ListHeaderComponent={
          <View>
            <View style={S.cover}>
              {me.cover_url ? <Image source={{ uri: me.cover_url }} style={S.coverImg} /> : null}
              <TouchableOpacity style={S.coverBtn} onPress={changeCover} disabled={busy}>
                <Ionicons name="image-outline" size={16} color={T.text} />
              </TouchableOpacity>
              <TouchableOpacity style={S.avatarWrap} onPress={changeAvatar} disabled={busy}>
                <View style={S.avatar}>
                  {me.avatar_url
                    ? <Image source={{ uri: me.avatar_url }} style={S.avatarImg} />
                    : <Text style={S.avatarT}>{(me.name || user?.name || '?')[0].toUpperCase()}</Text>}
                  {busy && <ActivityIndicator color={T.link} style={StyleSheet.absoluteFill} />}
                </View>
                <View style={S.cameraBadge}>
                  <Ionicons name="camera" size={14} color={T.bg} />
                </View>
              </TouchableOpacity>
            </View>

            <View style={S.info}>
              <View style={S.nameRow}>
                <Text style={S.name}>{me.name || user?.name}</Text>
                <BlueCheck user={me} size={18} />
              </View>
              <Text style={S.handle}>@{me.handle || user?.handle}</Text>
              {me.bio ? <Text style={S.bio}>{me.bio}</Text> : null}

              {/* No "Tokens" tile: `profiles.tokens` has a default of 100 and
                  nothing in the app ever changes it, so the number was fiction. */}
              <View style={S.stats}>
                <View style={S.stat}><Text style={S.num}>{followerCount}</Text><Text style={S.lbl}>Followers</Text></View>
                <View style={S.div} />
                <View style={S.stat}><Text style={S.num}>{followingCount}</Text><Text style={S.lbl}>Following</Text></View>
                <View style={S.div} />
                <View style={S.stat}><Text style={S.num}>{mine.length}</Text><Text style={S.lbl}>Posts</Text></View>
              </View>

              <View style={S.btnRow}>
                <TouchableOpacity style={S.editBtn} onPress={changeAvatar}>
                  <Ionicons name="camera-outline" size={16} color={T.bg} />
                  <Text style={S.editBtnT}>Change Photo</Text>
                </TouchableOpacity>
                {!me.is_premium && (
                  <TouchableOpacity style={S.verifyBtn} onPress={() => setPremium(true)}>
                    <Ionicons name="checkmark-circle-outline" size={16} color={T.text} />
                    <Text style={S.verifyBtnT}>Get Verified</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            <View style={S.tabs}>
              <TouchableOpacity style={[S.tab, tab==='posts' && S.tabActive]} onPress={() => setTab('posts')}>
                <Ionicons name="grid-outline" size={16} color={tab==='posts' ? T.text : T.muted} />
                <Text style={[S.tabT, tab==='posts' && S.tabTActive]}>Posts</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[S.tab, tab==='saved' && S.tabActive]} onPress={() => setTab('saved')}>
                <Ionicons name="bookmark-outline" size={16} color={tab==='saved' ? T.text : T.muted} />
                <Text style={[S.tabT, tab==='saved' && S.tabTActive]}>Saved</Text>
              </TouchableOpacity>
            </View>
          </View>
        }
        renderItem={({ item }) => <PostCard post={item} user={usersById[item.userId] || me} />}
        ListEmptyComponent={
          <View style={S.empty}>
            <Ionicons name="cube-outline" size={40} color={T.muted} />
            <Text style={S.emptyT}>No posts yet</Text>
          </View>
        }
      />
      )}

      <Modal visible={edit} transparent animationType="slide">
        <View style={S.modalBg}>
          <View style={S.modal}>
            <Text style={S.modalTitle}>Edit Profile</Text>
            <TextInput style={S.in} placeholder="Name" placeholderTextColor={T.muted} value={form.name} onChangeText={t => setForm({...form, name:t})} />
            <TextInput style={S.in} placeholder="Handle" placeholderTextColor={T.muted} autoCapitalize="none" value={form.handle} onChangeText={t => setForm({...form, handle:t})} />
            <TextInput style={[S.in, { height: 80 }]} placeholder="Bio" placeholderTextColor={T.muted} multiline value={form.bio} onChangeText={t => setForm({...form, bio:t})} />
            <View style={S.modalActions}>
              <TouchableOpacity style={S.cancel} onPress={() => setEdit(false)}><Text style={S.cancelT}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={S.go} onPress={save} disabled={busy}><Text style={S.goT}>Save</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <PremiumModal visible={premium} onClose={() => setPremium(false)} />
    </SafeAreaView>
  );
}

const S = StyleSheet.create({
  c: { flex: 1, backgroundColor: T.bg },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: T.divider },
  topTitle: { color: T.text, fontSize: 18, fontWeight: '800' },
  cover: { height: 150, backgroundColor: T.surface, position: 'relative' },
  coverImg: { width: '100%', height: '100%' },
  coverBtn: { position: 'absolute', top: 12, right: 12, width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: T.border },
  avatarWrap: { position: 'absolute', bottom: -50, left: 20 },
  avatar: { width: 100, height: 100, borderRadius: 50, backgroundColor: T.surface, borderWidth: 4, borderColor: T.bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarImg: { width: '100%', height: '100%' },
  avatarT: { color: T.text, fontSize: 40, fontWeight: '900' },
  cameraBadge: { position: 'absolute', bottom: 4, right: 4, width: 28, height: 28, borderRadius: 14, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: T.bg },
  info: { paddingTop: 60, paddingHorizontal: 20, alignItems: 'center', borderBottomWidth: 1, borderBottomColor: T.divider, paddingBottom: 16 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { color: T.text, fontSize: 22, fontWeight: '900' },
  handle: { color: T.muted, fontSize: 14, marginTop: 2 },
  bio: { color: T.subText, fontSize: 14, marginTop: 10, textAlign: 'center' },
  stats: { flexDirection: 'row', marginTop: 20, alignItems: 'center' },
  stat: { alignItems: 'center', paddingHorizontal: 22 },
  num: { color: T.text, fontSize: 20, fontWeight: '800' },
  lbl: { color: T.muted, fontSize: 11, marginTop: 2 },
  div: { width: 1, height: 22, backgroundColor: T.divider },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 18 },
  editBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: T.accent, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 22 },
  verifyBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: T.link, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 22 },
  verifyBtnT: { color: T.text, fontWeight: '800', fontSize: 13 },
  editBtnT: { color: T.bg, fontWeight: '800', fontSize: 13 },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: T.divider },
  tab: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, paddingVertical: 14 },
  tabActive: { borderBottomWidth: 2, borderBottomColor: T.accent },
  tabT: { color: T.muted, fontSize: 13, fontWeight: '600' },
  tabTActive: { color: T.text },
  empty: { padding: 60, alignItems: 'center', gap: 8 },
  emptyT: { color: T.muted, fontSize: 13 },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'flex-end' },
  modal: { backgroundColor: T.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, borderTopWidth: 1, borderColor: T.divider },
  modalTitle: { color: T.text, fontSize: 20, fontWeight: '800', marginBottom: 18 },
  in: { backgroundColor: T.surface, color: T.text, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: T.border, marginBottom: 12 },
  modalActions: { flexDirection: 'row', gap: 12, marginTop: 8 },
  cancel: { flex: 1, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: T.border, alignItems: 'center' },
  cancelT: { color: T.text, fontWeight: '700' },
  go: { flex: 1, padding: 14, borderRadius: 12, backgroundColor: T.accent, alignItems: 'center' },
  goT: { color: T.bg, fontWeight: '800' }
});
