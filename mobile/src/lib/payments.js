import { supabase } from './supabase';
import { stripeEnabled } from './stripe';

// Shown only if the price list cannot be fetched (offline, function undeployed).
// The amount actually charged always comes from the server's PRODUCTS table, so
// a stale value here can never change what a card is billed.
const FALLBACK_PRODUCTS = {
  sqawk_premium: { label: '$8', title: 'sqawk Premium', blurb: 'One payment, Premium unlocked for good.', mode: 'payment', amount: 800, currency: 'usd' },
  business_listing: { label: '$1', title: 'Business listing', blurb: 'One-off fee to publish a business in the local directory.', mode: 'payment', amount: 100, currency: 'usd' },
};

// The server owns the price. Fetching it here means the button, the receipt and
// the charge can never disagree; the bundled fallback is display only.
export async function getProducts() {
  try {
    const { data, error } = await supabase.functions.invoke('create-payment-intent', {
      body: { action: 'products' },
    });
    if (error || !data?.products) return FALLBACK_PRODUCTS;
    return { ...FALLBACK_PRODUCTS, ...data.products };
  } catch {
    return FALLBACK_PRODUCTS;
  }
}

// Shared Stripe PaymentSheet flow for any server-priced product.
//
// Returns `{ paid: true }` when the payment succeeded and `{ paid: false }` when
// the user cancelled (not an error). Throws only on a real failure. When Stripe
// is not configured the caller gets `{ paid: false, skipped: true }` so the
// feature still works in builds without a publishable key.
export async function payForProduct({ product, initPaymentSheet, presentPaymentSheet }) {
  if (!stripeEnabled || !initPaymentSheet || !presentPaymentSheet) {
    return { paid: false, skipped: true };
  }

  // The amount is chosen server side from the product name.
  const { data, error } = await supabase.functions.invoke('create-payment-intent', {
    body: { product },
  });
  // A non-2xx status also sets `error`, but the body carries the reason the
  // server refused (payment_not_completed, payment_not_yours, ...), which is far
  // more useful than "Edge Function returned a non-2xx status code".
  if (data?.error) throw new Error(data.detail || data.error);
  if (error) throw new Error(error.message);

  const init = await initPaymentSheet({
    merchantDisplayName: 'sqawk',
    paymentIntentClientSecret: data.clientSecret,
    customerId: data.customer,
    customerEphemeralKeySecret: data.ephemeralKey,
    allowsDelayedPaymentMethods: false,
  });
  if (init.error) throw new Error(init.error.message);

  const presented = await presentPaymentSheet();
  if (presented.error) {
    if (presented.error.code === 'Canceled') return { paid: false };
    throw new Error(presented.error.message);
  }
  // The id lets the caller ask the server to verify the charge. It grants nothing
  // on its own — `confirm` re-checks the intent with Stripe.
  return { paid: true, paymentIntentId: data.paymentIntentId };
}

// Asks the server to verify a completed PaymentIntent. `product` must match the
// intent, so a $1 listing cannot be replayed into Premium. Throws if the server
// refuses, so a caller never treats an unverified charge as paid.
export async function confirmProduct({ product, paymentIntentId }) {
  const { data, error } = await supabase.functions.invoke('create-payment-intent', {
    body: { action: 'confirm', paymentIntentId, product },
  });
  // A non-2xx status also sets `error`, but the body carries the reason the
  // server refused (payment_not_completed, payment_not_yours, ...), which is far
  // more useful than "Edge Function returned a non-2xx status code".
  if (data?.error) throw new Error(data.detail || data.error);
  if (error) throw new Error(error.message);
  return data;
}
