import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { theme as T } from '../../theme';
import { explainError } from '../../lib/supabase';

// Shown when the app is opened from a password-recovery link. A usable link has
// already produced a session, so this only has to set the new password. An
// expired or reused link has no session, and says so rather than offering a form
// that cannot work.
export default function ResetPasswordScreen() {
  const { session, error, changePassword, resetPassword, signOut, clearRecovery } = useAuth();
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);

  const save = async () => {
    if (pw1.length < 6) return Alert.alert('Password too short', 'Use at least 6 characters.');
    if (pw1 !== pw2) return Alert.alert('Passwords do not match', 'Please re-enter your new password.');
    setBusy(true);
    try {
      await changePassword(pw1);
      clearRecovery();
      Alert.alert('Password updated', 'You are signed in with your new password.');
    } catch (e) {
      Alert.alert('Could not update password', explainError(e));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    const target = email.trim();
    if (!target) return Alert.alert('Email required', 'Enter the email on your account.');
    setSending(true);
    try {
      await resetPassword(target);
      Alert.alert('Check your inbox', `A new reset link is on its way to ${target}. Open it on this phone.`);
    } catch (e) {
      Alert.alert('Could not send a new link', explainError(e));
    } finally {
      setSending(false);
    }
  };

  if (!session) {
    return (
      <SafeAreaView style={S.c}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <View style={S.head}>
            <Text style={S.title}>Link expired</Text>
            <Text style={S.sub}>
              This reset link has already been used, or it is more than an hour old.
              Enter your email and we will send a fresh one.
            </Text>
            {!!error && <Text style={S.err}>{explainError(error)}</Text>}
          </View>

          <View style={S.form}>
            <View style={S.inputWrap}>
              <Ionicons name="mail-outline" size={18} color={T.muted} style={S.icon} />
              <TextInput style={S.input} placeholder="Email" placeholderTextColor={T.muted}
                autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
            </View>
            <TouchableOpacity style={[S.primary, sending && { opacity: 0.6 }]} disabled={sending} onPress={resend}>
              <Text style={S.primaryT}>{sending ? 'Sending…' : 'Send a new link'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => { clearRecovery(); signOut(); }} style={S.link}>
              <Text style={S.linkT}>Back to sign in</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={S.c}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={S.head}>
          <Text style={S.title}>New password</Text>
          <Text style={S.sub}>Choose a new password for your sqawk account.</Text>
        </View>

        <View style={S.form}>
          <View style={S.inputWrap}>
            <Ionicons name="lock-closed-outline" size={18} color={T.muted} style={S.icon} />
            <TextInput style={S.input} placeholder="New password" placeholderTextColor={T.muted}
              secureTextEntry value={pw1} onChangeText={setPw1} />
          </View>
          <View style={S.inputWrap}>
            <Ionicons name="lock-closed-outline" size={18} color={T.muted} style={S.icon} />
            <TextInput style={S.input} placeholder="Confirm new password" placeholderTextColor={T.muted}
              secureTextEntry value={pw2} onChangeText={setPw2} />
          </View>
          {pw2.length > 0 && pw1 !== pw2 && <Text style={S.warn}>Passwords do not match</Text>}

          <TouchableOpacity style={[S.primary, busy && { opacity: 0.6 }]} disabled={busy} onPress={save}>
            <Text style={S.primaryT}>{busy ? 'Saving…' : 'Update password'}</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={() => { clearRecovery(); signOut(); }} style={S.link}>
            <Text style={S.linkT}>Cancel and sign out</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const S = StyleSheet.create({
  c: { flex: 1, backgroundColor: T.bg, padding: 24 },
  head: { marginTop: 48, marginBottom: 32 },
  title: { color: T.text, fontSize: 32, fontWeight: '900' },
  sub: { color: T.muted, marginTop: 6, lineHeight: 20 },
  err: { color: T.danger, marginTop: 12, fontSize: 13 },
  form: { gap: 14 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: T.surface,
               borderRadius: 16, borderWidth: 1, borderColor: T.border, paddingHorizontal: 14, height: 54 },
  icon: { marginRight: 8 },
  input: { flex: 1, color: T.text, fontSize: 15, paddingVertical: 0 },
  warn: { color: T.danger, fontSize: 12, marginTop: -6 },
  primary: { backgroundColor: T.accent, paddingVertical: 16, borderRadius: 30,
             alignItems: 'center', marginTop: 8 },
  primaryT: { color: '#000', fontWeight: '800', fontSize: 16 },
  link: { alignItems: 'center', marginTop: 16 },
  linkT: { color: T.muted, fontSize: 14 }
});
