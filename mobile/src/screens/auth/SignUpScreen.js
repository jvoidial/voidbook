import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { theme as T } from '../../theme';
import { explainError } from '../../lib/supabase';

export default function SignUpScreen({ navigation }) {
  const { signUp } = useAuth();
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  const submit = async () => {
    if (!name.trim()) return Alert.alert('Missing name', 'Please enter your display name.');
    if (!email.trim()) return Alert.alert('Missing email', 'Please enter your email address.');
    if (password.length < 6) return Alert.alert('Password too short', 'Use at least 6 characters.');
    if (password !== confirm) return Alert.alert('Passwords do not match', 'Please re-enter your password.');
    setBusy(true);
    try {
      const data = await signUp({ name, handle: handle || name, email, password });
      // With email confirmation on — the default — Supabase returns no session,
      // so the navigator has nothing to switch on and this screen would sit
      // there looking like the button did nothing.
      if (!data?.session) {
        Alert.alert(
          'Confirm your email',
          `We sent a confirmation link to ${email.trim()}. Tap it on this phone and you will come straight back into sqawk.`,
          [{ text: 'OK', onPress: () => navigation.navigate('SignIn') }],
        );
      }
    }
    catch (e) { Alert.alert('Sign up failed', explainError(e)); }
    finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={S.c}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <TouchableOpacity onPress={() => navigation.goBack()} style={S.back}>
            <Ionicons name="chevron-back" size={26} color={T.text} />
          </TouchableOpacity>

          <View style={S.head}>
            <Text style={S.title}>Create account</Text>
            <Text style={S.sub}>Join sqawk. It only takes a moment.</Text>
          </View>

          <View style={S.form}>
            <View style={S.inputWrap}>
              <Ionicons name="person-outline" size={18} color={T.muted} style={S.icon} />
              <TextInput style={S.input} placeholder="Display name" placeholderTextColor={T.muted}
                value={name} onChangeText={setName} />
            </View>

            <View style={S.inputWrap}>
              <Ionicons name="at-outline" size={18} color={T.muted} style={S.icon} />
              <TextInput style={S.input} placeholder="Handle (e.g. yourname)" placeholderTextColor={T.muted}
                autoCapitalize="none" autoCorrect={false} value={handle} onChangeText={setHandle} />
            </View>

            <View style={S.inputWrap}>
              <Ionicons name="mail-outline" size={18} color={T.muted} style={S.icon} />
              <TextInput style={S.input} placeholder="Email" placeholderTextColor={T.muted}
                keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
                value={email} onChangeText={setEmail} />
            </View>

            <View style={S.inputWrap}>
              <Ionicons name="lock-closed-outline" size={18} color={T.muted} style={S.icon} />
              <TextInput style={S.input} placeholder="Password (min 6 chars)" placeholderTextColor={T.muted}
                secureTextEntry={!show} value={password} onChangeText={setPassword} />
              <TouchableOpacity onPress={() => setShow(s => !s)} style={S.icon}>
                <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={18} color={T.muted} />
              </TouchableOpacity>
            </View>

            <View style={S.inputWrap}>
              <Ionicons name="lock-closed-outline" size={18} color={T.muted} style={S.icon} />
              <TextInput style={S.input} placeholder="Confirm password" placeholderTextColor={T.muted}
                secureTextEntry={!show} value={confirm} onChangeText={setConfirm} />
              {confirm.length > 0 && (
                <Ionicons name={confirm === password ? 'checkmark-circle' : 'close-circle'}
                  size={18} color={confirm === password ? T.text : T.danger} />
              )}
            </View>

            <TouchableOpacity style={[S.primary, busy && { opacity: 0.6 }]} disabled={busy} onPress={submit}>
              <Text style={S.primaryT}>{busy ? 'Creating…' : 'Create Account'}</Text>
            </TouchableOpacity>

            <TouchableOpacity onPress={() => navigation.navigate('SignIn')} style={S.link}>
              <Text style={S.linkT}>Already have an account? <Text style={{ color: T.link }}>Sign in</Text></Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const S = StyleSheet.create({
  c: { flex: 1, backgroundColor: T.bg, padding: 24 },
  back: { width: 40, height: 40, alignItems: 'flex-start', justifyContent: 'center' },
  head: { marginTop: 24, marginBottom: 32 },
  title: { color: T.text, fontSize: 32, fontWeight: '900' },
  sub: { color: T.muted, marginTop: 6 },
  form: { gap: 14 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: T.surface,
               borderRadius: 16, borderWidth: 1, borderColor: T.border, paddingHorizontal: 14, height: 54 },
  icon: { marginRight: 8 },
  input: { flex: 1, color: T.text, fontSize: 15, paddingVertical: 0 },
  primary: { backgroundColor: T.accent, paddingVertical: 16, borderRadius: 30,
             alignItems: 'center', marginTop: 8 },
  primaryT: { color: '#000', fontWeight: '800', fontSize: 16 },
  link: { alignItems: 'center', marginTop: 16 },
  linkT: { color: T.muted, fontSize: 14 }
});
