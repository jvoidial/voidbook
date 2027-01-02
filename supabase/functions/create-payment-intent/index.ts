// Supabase Edge Function: create-payment-intent
//
// Creates (or reuses) a Stripe Customer for the signed-in caller and returns a
// PaymentIntent client secret for the Premium subscription. The Stripe secret
// key never reaches the client: it lives here as the STRIPE_SECRET_KEY secret.
//
// Deploy:
//   supabase secrets set STRIPE_SECRET_KEY="sk_live_..."
//   supabase functions deploy create-payment-intent
//
// Request  (POST, Authorization: Bearer <supabase access token>):
//   { "product": "sqawk_premium" }        // optional; defaults to sqawk_premium
//   { "product": "business_listing" }     // $1 business listing fee
//   amount/currency are decided here, not by the client
//
//   { "action": "confirm", "paymentIntentId": "pi_..." }
//   Verifies the intent with Stripe and grants the Premium entitlement. The
//   client cannot grant it any other way: `grant_premium_entitlement` is
//   revoked from every client role and needs the service role key.
// Response:
//   { "clientSecret": "pi_..._secret_...", "ephemeralKey": "...",
//     "customer": "cus_...", "publishableKey": "pk_...", "paymentIntentId": "pi_..." }
//   { "premium": true }                   // confirm action
//   { "products": { ... } }               // { "action": "products" }, the price list
//
// The client passes clientSecret/ephemeralKey/customer to `initPaymentSheet`.

// `npm:` specifiers are resolved at deploy time and vendored by the Edge
// Runtime. The previous `https://esm.sh/...` imports were fetched at cold
// start, so an esm.sh hiccup turned into WORKER_ERROR on every request.
import { createClient } from 'npm:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@16';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

// Prices live server side on purpose: a client-supplied amount would let anyone
// buy Premium (or list a business) for 1 cent.
//
// This table is also the single source of truth for what the app displays.
// `action: 'products'` returns it, so a price change is a one-line edit here
// rather than an edit in the client that has to stay in step with the charge.
type Product = {
  amount: number; currency: string; label: string; title: string; blurb: string; mode: string;
};

const PRODUCTS: Record<string, Product> = {
  sqawk_premium: {
    amount: 800,
    currency: 'usd',
    label: '$8',
    title: 'sqawk Premium',
    blurb: 'One payment, Premium unlocked for good.',
    mode: 'payment',
  },
  business_listing: {
    amount: 100,
    currency: 'usd',
    label: '$1',
    title: 'Business listing',
    blurb: 'One-off fee to publish a business in the local directory.',
    mode: 'payment',
  },
};

// What the client is allowed to see. `amount` is included so the app can show
// the exact figure it will be charged, but the charge itself is created from
// PRODUCTS above, never from the response.
function catalogue() {
  return {
    products: Object.fromEntries(
      Object.entries(PRODUCTS).map(([key, p]) => [key, {
        label: p.label, title: p.title, blurb: p.blurb, mode: p.mode,
        amount: p.amount, currency: p.currency,
      }]),
    ),
  };
}

// A service-role client, used only to grant the Premium entitlement after Stripe
// confirms the charge. The key is a function secret and never leaves the server.
function serviceClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

// Verifies a completed PaymentIntent. For Premium it also grants the
// entitlement; for any other product it only confirms the charge.
//
// This is the only path to `is_premium = true`. Every check is server side: the
// intent must exist, be paid, and belong to the caller, and its product must
// match the one being confirmed. The client's only input is the intent id,
// which on its own grants nothing.
async function confirmPayment({ stripe, user, paymentIntentId, product }: {
  stripe: Stripe;
  user: { id: string };
  paymentIntentId?: string | null;
  product: string | null;
}) {
  if (!paymentIntentId) return json({ error: 'missing_payment_intent' }, 400);

  let intent;
  try {
    intent = await stripe.paymentIntents.retrieve(String(paymentIntentId));
  } catch (e) {
    return json({ error: 'payment_intent_not_found', detail: String((e as Error)?.message || e) }, 404);
  }

  // A succeeded intent is the proof of payment. `processing` is not enough.
  if (intent.status !== 'succeeded') {
    return json({ error: 'payment_not_completed', status: intent.status }, 402);
  }

  // Tie the charge to this user, so someone else's intent id is useless here.
  if (intent.metadata?.supabase_user_id !== user.id) {
    return json({ error: 'payment_not_yours' }, 403);
  }

  // The product on the intent must be the one being confirmed, so a $1 listing
  // cannot be replayed into an $8 Premium entitlement.
  const intentProduct = intent.metadata?.product;
  if (product && intentProduct !== product) {
    return json({ error: 'wrong_product', product: intentProduct ?? null }, 400);
  }

  const admin = serviceClient();
  if (!admin) return json({ error: 'server_misconfigured', detail: 'SUPABASE_SERVICE_ROLE_KEY not set' }, 500);

  // Ledger of money received, for every product. Idempotent on the intent id, so
  // the confirm action, a replay of it and the webhook all collapse to one row.
  // A failure here is returned rather than ignored: the client treats a failed
  // confirm as "not paid", which is the safe direction.
  const { error: ledgerError } = await admin.rpc('record_product_purchase', {
    p_user_id: user.id,
    p_payment_intent_id: intent.id,
    p_product: intentProduct,
    p_amount: intent.amount,
    p_currency: intent.currency,
  });
  if (ledgerError) return json({ error: 'purchase_not_recorded', detail: ledgerError.message }, 500);

  // Only a Premium purchase grants the entitlement.
  if (intentProduct !== 'sqawk_premium') {
    return json({ verified: true });
  }

  const { data, error } = await admin.rpc('grant_premium_entitlement', {
    p_user_id: user.id,
    p_payment_intent_id: intent.id,
    p_amount: intent.amount,
    p_currency: intent.currency,
  });
  if (error) return json({ error: 'grant_failed', detail: error.message }, 500);

  return json({ premium: true, alreadyGranted: data === false });
}

const handler = async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const secret = Deno.env.get('STRIPE_SECRET_KEY');
  if (!secret) return json({ error: 'server_misconfigured', detail: 'STRIPE_SECRET_KEY not set' }, 500);

  // Read the body once. `action: 'confirm'` means "verify a completed payment
  // and grant Premium"; anything else means "create a PaymentIntent".
  const body = await req.json().catch(() => ({}));
  const action = body?.action ? String(body.action) : 'create';

  // The client names a product; the price is looked up here. Unknown names are
  // rejected rather than defaulted, so a typo can never charge the wrong price.
  let product = 'sqawk_premium';
  if (body?.product) product = String(body.product);

  const stripe = new Stripe(secret, { apiVersion: '2024-06-20' });

  // Identify the caller from their Supabase JWT so the Stripe customer is tied
  // to a real user rather than being trusted from the request body.
  const authHeader = req.headers.get('Authorization') || '';
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return json({ error: 'not_authenticated' }, 401);

  // The price list, so the app never hardcodes a figure that could drift from
  // the amount actually charged. Read-only; no Stripe call needed.
  if (action === 'products') return json({ ...catalogue(), publishableKey: Deno.env.get('STRIPE_PUBLISHABLE_KEY') ?? null });

  if (action === 'confirm') {
    return confirmPayment({ stripe, user, paymentIntentId: body?.paymentIntentId, product: body?.product ? product : null });
  }

  const price = PRODUCTS[product];
  if (!price) return json({ error: 'unknown_product', detail: product }, 400);

  try {
    // Reuse the customer across purchases; search by the metadata we set, since
    // the id is not stored on the profile.
    const existing = await stripe.customers.search({
      query: `metadata['supabase_user_id']:'${user.id}'`,
      limit: 1,
    });
    const customer = existing.data[0] ?? await stripe.customers.create({
      email: user.email ?? undefined,
      metadata: { supabase_user_id: user.id },
    });

    const ephemeralKey = await stripe.ephemeralKeys.create(
      { customer: customer.id },
      { apiVersion: '2024-06-20' },
    );

    const intent = await stripe.paymentIntents.create({
      amount: price.amount,
      currency: price.currency,
      customer: customer.id,
      automatic_payment_methods: { enabled: true },
      metadata: { supabase_user_id: user.id, product },
    });

    return json({
      clientSecret: intent.client_secret,
      // Returned so the client can ask us to confirm and grant Premium once the
      // sheet reports success; the id alone grants nothing.
      paymentIntentId: intent.id,
      ephemeralKey: ephemeralKey.secret,
      customer: customer.id,
      publishableKey: Deno.env.get('STRIPE_PUBLISHABLE_KEY') ?? null,
    });
  } catch (e) {
    return json({ error: 'stripe_request_failed', detail: String((e as Error)?.message || e) }, 502);
  }
};

Deno.serve(async (req) => {
  try {
    return await handler(req);
  } catch (e) {
    // An uncaught throw would be reported as an opaque WORKER_ERROR. A 500 is
    // correct either way (Stripe retries, the client shows an error), but this
    // response says what actually broke.
    return json({ error: 'unhandled', detail: String((e as Error)?.message || e) }, 500);
  }
});
