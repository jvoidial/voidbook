import React, { useEffect, useRef, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, TextInput, StyleSheet, Modal, Alert, KeyboardAvoidingView, Platform, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { theme as T } from '../theme';

export default function MessagesScreen({ route }) {
  const { state, sendMessage, createConversation, markConversationRead } = useApp();
  const { user } = useAuth();
  const me = user?.id;
  const [active, setActive] = useState(null);
  const [text, setText] = useState('');
  const [newChat, setNewChat] = useState(false);
  const listRef = useRef(null);
  const usersById = Object.fromEntries((state.users || []).map(u => [u.id, u]));
  // Exclude yourself so the "New Message" picker never offers a self-chat.
  const others = (state.users || []).filter(u => u.id !== me);

  const openConversation = (id) => {
    setActive(id);
    if (id) markConversationRead(id);
  };

  // A "Message" tap on a profile navigates here with the conversation to open.
  useEffect(() => {
    const id = route?.params?.conversationId;
    if (id) openConversation(id);
  }, [route?.params?.conversationId]);

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    try { await sendMessage(active, body); }
    catch (e) { Alert.alert('Message failed', e.message); }
  };

  const startChat = async (otherId) => {
    try {
      const id = await createConversation(otherId);
      setNewChat(false);
      openConversation(id);
    } catch (e) { Alert.alert('Could not start chat', e.message); }
  };

  if (active) {
    const conv = (state.conversations || []).find(c => c.id === active);
    const other = usersById[conv?.withUserId];
    return (
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: T.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SafeAreaView style={S.c} edges={['top']}>
        <View style={S.top}>
          <TouchableOpacity onPress={() => setActive(null)}>
            <Ionicons name="chevron-back" size={26} color={T.text} />
          </TouchableOpacity>
          <View style={{ flex:1, alignItems:'center' }}>
            <Text style={S.title}>{other?.name}</Text>
            <Text style={S.sub}>{other?.handle}</Text>
          </View>
          <View style={{ width:26 }} />
        </View>
        <FlatList ref={listRef} data={conv?.messages || []} keyExtractor={i => i.id}
          contentContainerStyle={{ padding:16, gap:8 }}
          // Keep the newest message visible when the thread opens or grows.
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
          renderItem={({ item }) => {
            const mine = item.from === me;
            return (
              <View style={[S.bubble, mine ? S.mine : S.theirs]}>
                <Text style={[S.bubT, mine && { color: T.bg }]}>{item.text}</Text>
              </View>
            );
          }} />
        <View style={S.inputRow}>
          <TextInput style={S.input} placeholder="Message" placeholderTextColor={T.muted}
            value={text} onChangeText={setText} />
          <TouchableOpacity style={S.send} onPress={send}>
            <Ionicons name="send" size={18} color={T.bg} />
          </TouchableOpacity>
        </View>
      </SafeAreaView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <SafeAreaView style={S.c} edges={['top']}>
      <View style={S.top}>
        <Text style={S.title}>Messages</Text>
        <TouchableOpacity onPress={() => setNewChat(true)}>
          <Ionicons name="create-outline" size={24} color={T.link} />
        </TouchableOpacity>
      </View>
      <FlatList data={state.conversations || []} keyExtractor={i => i.id}
        renderItem={({ item }) => {
          const other = usersById[item.withUserId];
          const last = item.messages[item.messages.length - 1];
          const unread = item.messages.filter(m => m.from !== me && !m.read).length;
          return (
            <TouchableOpacity style={S.row} onPress={() => openConversation(item.id)}>
              <View style={S.av}>
                {other?.avatar_url
                  ? <Image source={{ uri: other.avatar_url }} style={S.avImg} />
                  : <Text style={S.avT}>{other?.name?.[0] || '?'}</Text>}
              </View>
              <View style={{ flex:1 }}>
                <Text style={S.nm}>{other?.name}</Text>
                <Text style={[S.hd, unread > 0 && { color: T.text, fontWeight: '600' }]} numberOfLines={1}>
                  {last?.text || 'Start the conversation'}
                </Text>
              </View>
              {unread > 0 && <View style={S.badge}><Text style={S.badgeT}>{unread}</Text></View>}
              <Ionicons name="chevron-forward" size={18} color={T.muted} />
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={<Text style={S.empty}>No conversations. Start a new chat.</Text>} />

      <Modal visible={newChat} transparent animationType="slide">
        <View style={S.modalBg}>
          <View style={S.modal}>
            <View style={S.modalHead}>
              <Text style={S.modalTitle}>New Message</Text>
              <TouchableOpacity onPress={() => setNewChat(false)}>
                <Ionicons name="close" size={24} color={T.text} />
              </TouchableOpacity>
            </View>
            <FlatList data={others}
              style={S.modalList}
              keyExtractor={i => i.id}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <TouchableOpacity style={S.row} onPress={() => startChat(item.id)}>
                  <View style={S.av}><Text style={S.avT}>{String(item.name || '?')[0].toUpperCase()}</Text></View>
                  <View style={{ flex:1 }}>
                    <Text style={S.nm}>{item.name}</Text>
                    <Text style={S.hd}>{item.handle}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={T.muted} />
                </TouchableOpacity>
              )}
              ListEmptyComponent={
                <Text style={S.modalEmpty}>
                  No one to message yet. Other accounts will appear here once they sign up.
                </Text>
              } />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const S = StyleSheet.create({
  c: { flex:1, backgroundColor:T.bg },
  top: { flexDirection:'row', justifyContent:'space-between', alignItems:'center',
         padding:16, borderBottomWidth:1, borderBottomColor:T.border },
  title: { color:T.text, fontSize:20, fontWeight:'800' },
  sub: { color:T.muted, fontSize:12 },
  row: { flexDirection:'row', alignItems:'center', padding:16, borderBottomWidth:1, borderBottomColor:T.border },
  avImg: { width: '100%', height: '100%' },
  av: { width:46, height:46, borderRadius:23, backgroundColor:T.surface,
        alignItems:'center', justifyContent:'center', marginRight:12,
        borderWidth:1, borderColor:T.border },
  avT: { color:T.text, fontWeight:'900', fontSize:16 },
  nm: { color:T.text, fontWeight:'bold', fontSize:15 },
  hd: { color:T.muted, fontSize:13, marginTop:2 },
  badge: { minWidth:22, height:22, borderRadius:11, backgroundColor:T.link,
           alignItems:'center', justifyContent:'center', paddingHorizontal:6, marginRight:6 },
  badgeT: { color:'#FFFFFF', fontSize:12, fontWeight:'700' },
  bubble: { padding:12, borderRadius:20, maxWidth:'78%' },
  mine: { backgroundColor:T.accent, alignSelf:'flex-end', borderBottomRightRadius:6 },
  theirs: { backgroundColor:T.surface, alignSelf:'flex-start', borderBottomLeftRadius:6 },
  bubT: { color:T.text, fontSize:15 },
  inputRow: { flexDirection:'row', padding:12, borderTopWidth:1, borderTopColor:T.border, alignItems:'center' },
  input: { flex:1, backgroundColor:T.surface, color:T.text, padding:12,
           borderRadius:22, borderWidth:1, borderColor:T.border },
  send: { backgroundColor:T.accent, width:42, height:42, borderRadius:21,
          alignItems:'center', justifyContent:'center', marginLeft:8 },
  empty: { color:T.muted, textAlign:'center', marginTop:40 },
  modalBg: { flex:1, backgroundColor:'rgba(0,0,0,0.75)', justifyContent:'flex-end' },
  modal: { backgroundColor:T.bg, borderTopLeftRadius:24, borderTopRightRadius:24,
           padding:20, maxHeight:'75%', borderTopWidth:1, borderColor:T.border },
  // The modal is capped at 75% height but is not itself scrollable, so the list
  // must shrink into the available space and scroll internally. Without this a
  // long user list overflows past the cap and the rows below it are unreachable.
  modalList: { flexShrink:1 },
  modalEmpty: { color:T.muted, textAlign:'center', paddingVertical:32 },
  modalHead: { flexDirection:'row', justifyContent:'space-between', alignItems:'center', marginBottom:12 },
  modalTitle: { color:T.text, fontSize:20, fontWeight:'800' }
});
