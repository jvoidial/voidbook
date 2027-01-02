import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, ScrollView, Modal, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import PremiumModal from '../components/PremiumModal';
import { APP_VERSION } from '../lib/appInfo';
import { supabase } from '../lib/supabase';
import { theme as T } from '../theme';

export default function SettingsScreen() {
  const nav = useNavigation();
  const { signOut, changePassword, profile } = useAuth();
  const { deleteAccount } = useApp();
  const [pwOpen, setPwOpen] = useState(false);
  const [premium, setPremium] = useState(false);
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [receipts, setReceipts] = useState(null); // null = not loaded, [] = none
  const [blockedOpen, setBlockedOpen] = useState(false);
  const { state, unblockUser } = useApp();
  const blockedUsers = (state.users || []).filter(u => (state.blocked || []).includes(u.id));

  const isAdmin = !!profile?.is_admin;

  const confirmSignOut = () => Alert.alert('Sign Out?', 'You can sign back in any time.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign Out', style: 'destructive', onPress: () => signOut() }
  ]);

  // Deleting the account is irreversible and removes every post, message and
  // purchase, so it is confirmed twice: the first tap explains the consequence,
  // the second carries it out. The stores require this option to exist for any
  // app that lets you create an account.
  // The receipts the server recorded when Stripe confirmed a charge. This is the
  // only proof of purchase a sideloaded build can show, since there is no store
  // receipt to fall back on.
  const openReceipts = async () => {
    setReceipts([]);
    try {
      // `product_purchases` is the sales ledger: one row per verified charge for
      // any product. `premium_purchases` is the entitlement record and only ever
      // holds Premium, so on its own it would hide the $1 listing fee.
      const [ledger, premium] = await Promise.all([
        supabase.from('product_purchases')
          .select('payment_intent_id, product, amount, currency, created_at')
          .order('created_at', { ascending: false }),
        supabase.from('premium_purchases')
          .select('payment_intent_id, amount, currency, created_at')
          .order('created_at', { ascending: false }),
      ]);
      if (ledger.error) throw ledger.error;
      const seen = new Set((ledger.data || []).map(r => r.payment_intent_id));
      // Premium bought before the ledger existed (migration 012) still shows.
      const older = (premium.error ? [] : premium.data || [])
        .filter(r => !seen.has(r.payment_intent_id));
      setReceipts([...(ledger.data || []), ...older]
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)));
    } catch (e) {
      setReceipts(null);
      Alert.alert('Could not load purchases', e.message);
    }
  };

  const confirmDelete = () => Alert.alert(
    'Delete account?',
    'This removes your profile, posts, messages and photos for good. It cannot be undone and Premium is not refunded.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => Alert.alert(
        'Last chance',
        'Your account will be deleted immediately.',
        [
          { text: 'Keep my account', style: 'cancel' },
          { text: 'Delete for good', style: 'destructive', onPress: runDelete }
        ]
      ) }
    ]
  );

  const runDelete = async () => {
    try {
      await deleteAccount();
      // The auth user is gone, so the local session is stale; signing out drops
      // it and returns to the welcome screen.
      await signOut();
    } catch (e) {
      Alert.alert('Could not delete your account', e.message);
    }
  };

  const closePw = () => { setPwOpen(false); setPw1(''); setPw2(''); };

  const savePassword = async () => {
    if (pw1.length < 6) return Alert.alert('Password too short', 'Use at least 6 characters.');
    if (pw1 !== pw2) return Alert.alert('Passwords do not match', 'Please re-enter your new password.');
    setBusy(true);
    try {
      await changePassword(pw1);
      closePw();
      Alert.alert('Password updated', 'Use your new password next time you sign in.');
    } catch (e) {
      Alert.alert('Could not update password', e.message);
    } finally {
      setBusy(false);
    }
  };

  const Row = ({ icon, label, value, onPress, danger, locked }) => (
    <TouchableOpacity style={S.item} onPress={onPress} disabled={!onPress}>
      <View style={S.itemLeft}>
        <Ionicons name={icon} size={20} color={danger ? T.danger : T.text} />
        <Text style={[S.itemT, danger && { color: T.danger }]}>{label}</Text>
      </View>
      {locked ? (
        <View style={S.locked}>
          <Text style={S.lockedT}>{value}</Text>
          <Ionicons name="lock-closed" size={12} color={T.muted} />
        </View>
      ) : (
        <Ionicons name="chevron-forward" size={18} color={T.muted} />
      )}
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={S.c} edges={['top']}>
      <View style={S.top}><Text style={S.title}>Settings</Text></View>
      <ScrollView>
        <View style={S.section}>
          <Text style={S.secTitle}>Account</Text>
          <Row icon="person-outline" label="Edit Profile" onPress={() => nav.navigate('Profile')} />
          <Row icon="key-outline" label="Change Password" onPress={() => setPwOpen(true)} />
          <Row icon="lock-closed-outline" label="Privacy & Safety"
            onPress={() => Alert.alert('Privacy & Safety', 'Public posts are visible to everyone signed in; posts you set to Followers only are readable by your followers. Your email is never shown to other users. To report someone, open their profile and tap the ··· menu.')} />
          {/* Blocking is reversible, which means it needs a place to undo it
              without hunting for the profile again. */}
          <Row icon="hand-left-outline" label="Blocked accounts"
            value={String((state.blocked || []).length)}
            onPress={() => setBlockedOpen(true)} />
          <Row icon="shield-checkmark-outline" label="Security"
            onPress={() => Alert.alert('Security', 'Your session is stored securely on this device and refreshed automatically.')} />
        </View>

        <View style={S.section}>
          <Text style={S.secTitle}>Premium</Text>
          {profile?.is_premium ? (
            <Row icon="checkmark-circle" label="Premium active" value="Verified" locked />
          ) : (
            <Row icon="checkmark-circle-outline" label="Get sqawk Premium" onPress={() => setPremium(true)} />
          )}
          <Row icon="receipt-outline" label="Purchases" onPress={openReceipts} />
        </View>

        <View style={S.section}>
          <Text style={S.secTitle}>Appearance</Text>
          {/* sqawk is strictly black & white, so the theme is fixed rather than a toggle. */}
          <Row icon="moon-outline" label="Dark Mode" value="Always On" locked />
        </View>

        <View style={S.section}>
          <Text style={S.secTitle}>About</Text>
          <Row icon="information-circle-outline" label={`sqawk v${APP_VERSION}`}
            onPress={() => Alert.alert('sqawk', 'A black and white social layer.')} />
        </View>

        {isAdmin && (
          <View style={S.section}>
            <Text style={S.secTitle}>Admin</Text>
            <Row icon="construct-outline" label="Admin Panel" onPress={() => nav.navigate('Admin')} />
          </View>
        )}

        <TouchableOpacity style={S.signOut} onPress={confirmSignOut}>
          <Ionicons name="log-out-outline" size={20} color={T.danger} />
          <Text style={S.signOutT}>Sign Out</Text>
        </TouchableOpacity>

        <TouchableOpacity style={S.deleteBtn} onPress={confirmDelete}>
          <Text style={S.deleteT}>Delete account</Text>
        </TouchableOpacity>
      </ScrollView>

      <Modal visible={pwOpen} transparent animationType="slide" onRequestClose={closePw}>
        <View style={S.modalBg}>
          <View style={S.modal}>
            <Text style={S.modalTitle}>Change Password</Text>
            <Text style={S.modalSub}>Pick something long and unique.</Text>

            <TextInput style={S.in} placeholder="New password" placeholderTextColor={T.muted}
              secureTextEntry value={pw1} onChangeText={setPw1} />
            <TextInput style={S.in} placeholder="Confirm new password" placeholderTextColor={T.muted}
              secureTextEntry value={pw2} onChangeText={setPw2} />
            {pw2.length > 0 && pw1 !== pw2 && (
              <Text style={S.warn}>Passwords do not match</Text>
            )}

            <View style={S.modalActions}>
              <TouchableOpacity style={S.cancel} onPress={closePw}>
                <Text style={S.cancelT}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={S.go} disabled={busy} onPress={savePassword}>
                <Text style={S.goT}>{busy ? 'Saving…' : 'Update'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={blockedOpen} transparent animationType="slide" onRequestClose={() => setBlockedOpen(false)}>
        <View style={S.modalBg}>
          <View style={S.modal}>
            <Text style={S.modalTitle}>Blocked account{(state.blocked || []).length === 1 ? '' : 's'}</Text>
            <Text style={S.modalSub}>Their posts and replies are hidden from you.</Text>
            {blockedUsers.length === 0 ? (
              <Text style={S.receiptEmpty}>You have not blocked anyone.</Text>
            ) : (
              <ScrollView style={{ maxHeight: 280 }}>
                {blockedUsers.map(u => (
                  <View key={u.id} style={S.receipt}>
                    <View style={{ flex: 1 }}>
                      <Text style={S.receiptAmt}>{u.name}</Text>
                      <Text style={S.receiptDate}>@{String(u.handle || '').replace(/^@/, '')}</Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => unblockUser(u.id).catch(e =>
                        Alert.alert('Could not unblock', e?.message || 'Please try again.'))}
                    >
                      <Text style={S.unblock}>Unblock</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            )}
            <View style={S.modalActions}>
              <TouchableOpacity style={S.cancel} onPress={() => setBlockedOpen(false)}>
                <Text style={S.cancelT}>Done</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={receipts !== null} transparent animationType="slide" onRequestClose={() => setReceipts(null)}>
        <View style={S.modalBg}>
          <View style={S.modal}>
            <Text style={S.modalTitle}>Purchases</Text>
            <Text style={S.modalSub}>Every completed payment on this account.</Text>
            {(receipts || []).length === 0 ? (
              <Text style={S.receiptEmpty}>No purchases yet.</Text>
            ) : (
              <ScrollView style={{ maxHeight: 280 }}>
                {(receipts || []).map(r => (
                  <View key={r.payment_intent_id} style={S.receipt}>
                    <View style={{ flex: 1 }}>
                      <Text style={S.receiptAmt}>
                        {(r.amount / 100).toFixed(2)} {String(r.currency || '').toUpperCase()}
                        {r.product ? ` · ${r.product === 'sqawk_premium' ? 'Premium' : r.product.replace(/_/g, ' ')}` : ''}
                      </Text>
                      <Text style={S.receiptDate}>{new Date(r.created_at).toLocaleString()}</Text>
                    </View>
                    <Text style={S.receiptId}>{String(r.payment_intent_id).slice(-10)}</Text>
                  </View>
                ))}
              </ScrollView>
            )}
            <View style={S.modalActions}>
              <TouchableOpacity style={S.cancel} onPress={() => setReceipts(null)}>
                <Text style={S.cancelT}>Close</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <PremiumModal visible={premium} onClose={() => setPremium(false)} />
    </SafeAreaView>
  );
}

const S = StyleSheet.create({
  c: { flex:1, backgroundColor:T.bg },
  top: { padding:16, borderBottomWidth:1, borderBottomColor:T.border },
  title: { color:T.text, fontSize:20, fontWeight:'800' },
  section: { marginTop:24, paddingHorizontal:16 },
  secTitle: { color:T.muted, fontSize:12, textTransform:'uppercase', letterSpacing:1, marginBottom:8 },
  item: { flexDirection:'row', justifyContent:'space-between', alignItems:'center',
          paddingVertical:16, borderBottomWidth:1, borderBottomColor:T.border },
  itemLeft: { flexDirection:'row', alignItems:'center', gap:12 },
  itemT: { color:T.text, fontSize:15 },
  locked: { flexDirection:'row', alignItems:'center', gap:6 },
  lockedT: { color:T.muted, fontSize:13, fontWeight:'600' },
  signOut: { flexDirection:'row', alignItems:'center', justifyContent:'center', gap:8,
             margin:24, padding:16, borderRadius:12, borderWidth:1, borderColor:T.danger },
  signOutT: { color:T.danger, fontWeight:'800', fontSize:15 },
  deleteBtn: { alignItems:'center', paddingBottom:40 },
  deleteT: { color:T.muted, fontSize:13, textDecorationLine:'underline' },
  receiptEmpty: { color:T.muted, fontSize:13, paddingVertical:12 },
  receipt: { flexDirection:'row', alignItems:'center', paddingVertical:12, borderBottomWidth:1, borderBottomColor:T.border },
  receiptAmt: { color:T.text, fontSize:15, fontWeight:'700' },
  receiptDate: { color:T.muted, fontSize:12, marginTop:2 },
  unblock: { color: T.link, fontSize: 13, fontWeight: '700' },
  receiptId: { color:T.muted, fontSize:11 },
  modalBg: { flex:1, backgroundColor:'rgba(0,0,0,0.85)', justifyContent:'center', padding:24 },
  modal: { backgroundColor:T.surface, borderRadius:20, padding:24, borderWidth:1, borderColor:T.border },
  modalTitle: { color:T.text, fontSize:20, fontWeight:'800' },
  modalSub: { color:T.muted, fontSize:13, marginTop:6, marginBottom:18 },
  in: { backgroundColor:T.bg, color:T.text, padding:14, borderRadius:12,
        borderWidth:1, borderColor:T.border, marginBottom:12 },
  warn: { color:T.danger, fontSize:12, marginTop:-6, marginBottom:8 },
  modalActions: { flexDirection:'row', gap:12, marginTop:8 },
  cancel: { flex:1, padding:14, borderRadius:12, borderWidth:1, borderColor:T.border, alignItems:'center' },
  cancelT: { color:T.text, fontWeight:'700' },
  go: { flex:1, padding:14, borderRadius:12, backgroundColor:T.accent, alignItems:'center' },
  goT: { color:'#000', fontWeight:'800' }
});
