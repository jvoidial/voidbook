import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, Alert, ScrollView, ActivityIndicator, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useStripe } from '@stripe/stripe-react-native';
import { useAuth } from '../context/AuthContext';
import { payForProduct, confirmProduct, getProducts } from '../lib/payments';
import { theme as T } from '../theme';

// Every line here must be something the code actually does. The list used to
// promise priority ranking and early access, neither of which exists, and a
// monthly subscription the payment flow never created.
const PERKS = [
  ['checkmark-circle', 'Blue checkmark', 'A badge on your profile and every post.'],
  ['infinite-outline', 'One payment', 'A single charge — not a subscription, so there is nothing to cancel.'],
  ['heart-outline', 'Support sqawk', 'You keep an independent, ad-free timeline alive.']
];

export default function PremiumModal({ visible, onClose }) {
  const { refreshSession } = useAuth();
  const [busy, setBusy] = useState(false);
  const [product, setProduct] = useState(null);

  // useStripe is safe to call outside StripeProvider (it returns null), so the
  // modal renders in builds without a publishable key.
  const { initPaymentSheet, presentPaymentSheet } = useStripe() || {};

  // The price comes from the server, which is also what decides the charge.
  // Hardcoding "$8" here is how the old copy promised a monthly subscription
  // that the payment code never created.
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    getProducts().then(p => { if (alive) setProduct(p.sqawk_premium); });
    return () => { alive = false; };
  }, [visible]);

  const subscribe = async () => {
    if (busy) return;

    try {
      setBusy(true);

      const { paid, skipped, paymentIntentId } = await payForProduct({
        product: 'sqawk_premium',
        initPaymentSheet,
        presentPaymentSheet,
      });
      if (!paid && !skipped) return; // user cancelled

      if (skipped) {
        // No publishable key configured. There is no charge to verify, so the
        // entitlement cannot be granted — telling the user it succeeded would be
        // a lie. Point them at the configuration instead.
        Alert.alert(
          Platform.OS === 'web' ? 'Buy Premium in the app' : 'Payments are not configured',
          Platform.OS === 'web'
            ? 'Cards are collected by the iOS and Android builds, so Premium is bought there. '
              + 'Sign in with this same account and it unlocks everywhere.'
            : 'This build has no Stripe publishable key, so Premium cannot be purchased yet.',
        );
        return;
      }

      // The server verifies the charge with Stripe and grants the entitlement;
      // the app never writes is_premium itself.
      await confirmProduct({ product: 'sqawk_premium', paymentIntentId });
      await refreshSession();
      onClose?.();
      Alert.alert('Welcome to sqawk Premium', 'Your account is now premium. The badge is on your profile.');
    } catch (e) {
      Alert.alert('Purchase failed', e.message);
    } finally {
      setBusy(false);
    }
  };

  const price = product?.label || '—';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={S.bg}>
        <View style={S.sheet}>
          <View style={S.head}>
            <View style={S.badge}>
              <Ionicons name="checkmark-circle" size={26} color={T.link} />
            </View>
            <TouchableOpacity onPress={onClose} style={S.close}>
              <Ionicons name="close" size={22} color={T.text} />
            </TouchableOpacity>
          </View>

          <Text style={S.title}>{product?.title || 'sqawk Premium'}</Text>
          <Text style={S.price}>
            {price}<Text style={S.per}> once</Text>
          </Text>
          <Text style={S.blurb}>{product?.blurb || 'One payment, Premium unlocked for good.'}</Text>

          <ScrollView style={{ maxHeight: 260 }} showsVerticalScrollIndicator={false}>
            {PERKS.map(([icon, title, body]) => (
              <View key={title} style={S.perk}>
                <Ionicons name={icon} size={20} color={T.text} style={S.perkIcon} />
                <View style={{ flex: 1 }}>
                  <Text style={S.perkT}>{title}</Text>
                  <Text style={S.perkB}>{body}</Text>
                </View>
              </View>
            ))}
          </ScrollView>

          <TouchableOpacity style={[S.cta, busy && { opacity: 0.6 }]} onPress={subscribe} disabled={busy}>
            {busy
              ? <ActivityIndicator color={T.bg} />
              : <Text style={S.ctaT}>Pay {price}</Text>}
          </TouchableOpacity>
          <TouchableOpacity style={S.later} onPress={onClose}>
            <Text style={S.laterT}>Maybe later</Text>
          </TouchableOpacity>
          <Text style={S.legal}>
            One-time payment. Premium does not renew, so there is nothing to cancel.
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const S = StyleSheet.create({
  bg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'flex-end' },
  // maxHeight keeps the CTA reachable on short screens: without it the perks
  // list pushes the buttons below the fold on small devices.
  sheet: { backgroundColor: T.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24,
           padding: 24, borderTopWidth: 1, borderColor: T.border, maxHeight: '92%' },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  badge: { width: 48, height: 48, borderRadius: 24, backgroundColor: T.linkDim,
           alignItems: 'center', justifyContent: 'center' },
  close: { padding: 4 },
  title: { color: T.text, fontSize: 26, fontWeight: '900', marginTop: 16 },
  price: { color: T.text, fontSize: 34, fontWeight: '900', marginTop: 4 },
  per: { color: T.muted, fontSize: 15, fontWeight: '600' },
  blurb: { color: T.subText, fontSize: 14, marginTop: 6, marginBottom: 20 },
  perk: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 16 },
  perkIcon: { marginRight: 12, marginTop: 1 },
  perkT: { color: T.text, fontSize: 15, fontWeight: '700' },
  perkB: { color: T.muted, fontSize: 13, marginTop: 2, lineHeight: 18 },
  cta: { backgroundColor: T.accent, paddingVertical: 16, borderRadius: 30,
         alignItems: 'center', marginTop: 8 },
  ctaT: { color: '#000', fontWeight: '800', fontSize: 16 },
  later: { alignItems: 'center', paddingVertical: 14 },
  laterT: { color: T.muted, fontSize: 14, fontWeight: '600' },
  legal: { color: T.muted, fontSize: 11, textAlign: 'center', marginTop: 2 }
});
