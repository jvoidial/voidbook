import React, { useCallback, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, Alert, RefreshControl, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { theme as T } from '../theme';

const ago = (ts) => {
  const mins = Math.floor((Date.now() - new Date(ts).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return 'just now';
  if (mins < 60) return `${mins}m live`;
  return `${Math.floor(mins / 60)}h live`;
};

export default function WatchScreen() {
  const nav = useNavigation();
  const { state, ready } = useApp();
  const { user } = useAuth();
  const [refreshing, setRefreshing] = useState(false);

  const live = state.live || [];

  // The list is kept current by the Realtime subscription in AppContext; this is
  // only for a manual refresh.
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const { error } = await supabase.from('live_sessions').select('id').limit(1);
      if (error) throw error;
    } catch (e) {
      Alert.alert('Could not refresh', e.message);
    } finally {
      setRefreshing(false);
    }
  }, []);

  const open = (item) => {
    nav.navigate('LiveRoom', { room: item.room, title: item.title, mode: item.mode, isHost: false });
  };

  return (
    <SafeAreaView style={S.c} edges={['top']}>
      <View style={S.top}>
        <Text style={S.title}>Watch</Text>
        <TouchableOpacity onPress={() => nav.navigate('StartLive')} hitSlop={10}>
          <Ionicons name="radio-outline" size={24} color={T.text} />
        </TouchableOpacity>
      </View>

      {!ready ? (
        <ActivityIndicator color={T.accent} style={{ marginTop: 40 }} />
      ) : (
        <FlatList
          data={live}
          keyExtractor={i => i.id}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={T.text} />}
          contentContainerStyle={{ paddingBottom: 96 }}
          renderItem={({ item }) => {
            const host = item.host || state.profiles?.[item.hostId] || null;
            const name = host?.name || 'Someone';
            const mine = item.hostId === user?.id;
            return (
              <TouchableOpacity style={S.card} onPress={() => open(item)} activeOpacity={0.85}>
                <View style={S.thumb}>
                  <Ionicons name={item.mode === 'audio' ? 'mic' : 'videocam'} size={26} color={T.text} />
                  <View style={S.livePill}><Text style={S.livePillT}>LIVE</Text></View>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={S.cardTitle} numberOfLines={2}>{item.title}</Text>
                  <Text style={S.cardSub} numberOfLines={1}>
                    {mine ? 'You' : name} · {ago(item.startedAt)}
                  </Text>
                  <Text style={S.cardMode}>{item.mode === 'audio' ? 'Audio space' : 'Video stream'}</Text>
                </View>
                <Ionicons name="play-circle" size={30} color={T.text} />
              </TouchableOpacity>
            );
          }}
          ListEmptyComponent={
            <View style={S.empty}>
              <Ionicons name="videocam-off-outline" size={44} color={T.muted} />
              <Text style={S.emptyT}>Nobody is live right now</Text>
              <Text style={S.emptyS}>Start a stream and it appears here for everyone.</Text>
              <TouchableOpacity style={S.cta} onPress={() => nav.navigate('StartLive')}>
                <Ionicons name="radio" size={16} color={T.bg} />
                <Text style={S.ctaT}>Go live</Text>
              </TouchableOpacity>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const S = StyleSheet.create({
  c: { flex: 1, backgroundColor: T.bg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: T.divider },
  title: { color: T.text, fontSize: 20, fontWeight: '800' },
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderBottomWidth: 1, borderBottomColor: T.divider },
  thumb: { width: 84, height: 60, borderRadius: 12, backgroundColor: T.surface, borderWidth: 1, borderColor: T.border, alignItems: 'center', justifyContent: 'center' },
  livePill: { position: 'absolute', top: 4, left: 4, backgroundColor: T.danger, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 },
  livePillT: { color: '#FFFFFF', fontSize: 9, fontWeight: '900', letterSpacing: 0.5 },
  cardTitle: { color: T.text, fontSize: 15, fontWeight: '700' },
  cardSub: { color: T.subText, fontSize: 13, marginTop: 3 },
  cardMode: { color: T.muted, fontSize: 12, marginTop: 3 },
  empty: { padding: 48, alignItems: 'center', gap: 10 },
  emptyT: { color: T.text, fontSize: 17, fontWeight: '800' },
  emptyS: { color: T.muted, fontSize: 13, textAlign: 'center' },
  cta: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: T.accent, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 24, marginTop: 8 },
  ctaT: { color: T.bg, fontWeight: '800', fontSize: 14 }
});
