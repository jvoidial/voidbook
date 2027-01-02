import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, Alert, ActivityIndicator } from 'react-native';
import { explainError } from '../lib/supabase';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { theme as T } from '../theme';

// The reasons match the `reports.reason` check constraint in migration 011. A
// value outside that list is rejected by the database, so they must be kept in
// step rather than invented per screen.
const REASONS = [
  ['spam', 'Spam or scam'],
  ['harassment', 'Harassment or bullying'],
  ['hate', 'Hate speech'],
  ['violence', 'Violence or threats'],
  ['sexual', 'Sexual content'],
  ['self_harm', 'Self-harm or suicide'],
  ['misinformation', 'Misinformation'],
  ['impersonation', 'Impersonation'],
  ['other', 'Something else']
];

export default function ReportSheet({ visible, onClose, targetKind, targetId }) {
  const { reportItem } = useApp();
  const [busy, setBusy] = useState(null);

  const submit = async (reason) => {
    if (busy) return;
    try {
      setBusy(reason);
      const created = await reportItem(targetKind, targetId, reason);
      onClose?.();
      Alert.alert(
        created ? 'Report received' : 'Already reported',
        created
          ? 'Thanks. Our moderators will review this.'
          : 'You have already reported this. We review every report.',
      );
    } catch (e) {
      Alert.alert('Could not send report', explainError(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={S.bg}>
        <View style={S.sheet}>
          <View style={S.head}>
            <Text style={S.title}>Report</Text>
            <TouchableOpacity onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={T.text} />
            </TouchableOpacity>
          </View>
          <Text style={S.sub}>Why are you reporting this?</Text>

          {REASONS.map(([key, label]) => (
            <TouchableOpacity key={key} style={S.row} onPress={() => submit(key)} disabled={!!busy}>
              <Text style={S.rowT}>{label}</Text>
              {busy === key
                ? <ActivityIndicator color={T.text} size="small" />
                : <Ionicons name="chevron-forward" size={16} color={T.muted} />}
            </TouchableOpacity>
          ))}
        </View>
      </View>
    </Modal>
  );
}

const S = StyleSheet.create({
  bg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: T.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24,
           padding: 20, borderTopWidth: 1, borderColor: T.border, maxHeight: '88%' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: T.text, fontSize: 20, fontWeight: '900' },
  sub: { color: T.muted, fontSize: 13, marginTop: 6, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
         paddingVertical: 14, borderTopWidth: 1, borderTopColor: T.divider },
  rowT: { color: T.text, fontSize: 15, fontWeight: '600' }
});
