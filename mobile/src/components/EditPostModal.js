import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Modal, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { useApp } from '../context/AppContext';
import { theme as T } from '../theme';

// Editing a post was implemented in AppContext (`editPost` sets `edited_at`) but
// nothing could reach it. Alert.prompt is iOS-only, so the editor has to be a
// real modal to work on both platforms.
const LIMIT = 5000;

export default function EditPostModal({ post, visible, onClose }) {
  const { editPost } = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visible) setText(post?.content || '');
  }, [visible, post?.id]);

  const save = async () => {
    const body = text.trim();
    if (!body) return Alert.alert('Post cannot be empty');
    if (body === post.content) { onClose?.(); return; }
    try {
      setBusy(true);
      await editPost(post.id, body);
      onClose?.();
    } catch (e) {
      Alert.alert('Could not save', e?.message || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={S.bg}>
        <View style={S.sheet}>
          <View style={S.head}>
            <TouchableOpacity onPress={onClose} hitSlop={10}>
              <Text style={S.cancel}>Cancel</Text>
            </TouchableOpacity>
            <Text style={S.title}>Edit post</Text>
            <TouchableOpacity onPress={save} disabled={busy} hitSlop={10}>
              {busy
                ? <ActivityIndicator color={T.text} />
                : <Text style={S.save}>Save</Text>}
            </TouchableOpacity>
          </View>
          <TextInput
            style={S.input}
            value={text}
            onChangeText={setText}
            multiline
            autoFocus
            maxLength={LIMIT}
            placeholderTextColor={T.muted}
          />
          <Text style={S.count}>{LIMIT - text.length}</Text>
        </View>
      </View>
    </Modal>
  );
}

const S = StyleSheet.create({
  bg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: T.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, borderTopWidth: 1, borderColor: T.border },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  title: { color: T.text, fontSize: 16, fontWeight: '800' },
  cancel: { color: T.subText, fontSize: 15 },
  save: { color: T.text, fontSize: 15, fontWeight: '800' },
  input: { color: T.text, fontSize: 16, lineHeight: 22, minHeight: 110, textAlignVertical: 'top' },
  count: { color: T.muted, fontSize: 12, textAlign: 'right', marginTop: 8 },
});
