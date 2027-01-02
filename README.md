# sqawk

A black-and-white social client: a timeline, replies, echoes (reposts), direct
messages, live streams, a local business directory and a small marketplace.

The app is React Native (Expo) and the backend is Supabase — Postgres with row
level security, Auth, Storage, Realtime and Deno edge functions. There is no
separate application server: the database is the backend, and every rule that
matters (who may read a post, who may grant Premium, who may mark a listing paid)
is enforced there rather than in the client.

The repository path is still `jvoidial/voidbook` because that is where the
project started. The product is **sqawk**, and the bundle identifiers stay
`com.voidial.voidbook` on purpose — see [Package identifiers](#package-identifiers).

---

## What is actually implemented

Everything below works against the database. Nothing in this list is a stub or a
placeholder screen.

**Reading and writing**
- Timeline of the newest posts, with Realtime inserts and updates.
- Post text plus one photo. Editing a post sets `edited_at` and the timeline
  shows "edited". Deleting is a soft delete (`deleted_at`), and other users stop
  seeing the post immediately.
- Per-post audience: `Anyone can see` or `Followers only`. This is enforced by a
  restrictive read policy in the database (migration `013`), not by the UI.
- Likes, echoes (reposts), bookmarks, replies — all optimistic, all rolled back
  with an error message if the write fails.
- Hashtags and @mentions are tappable: a tag opens its own page (server query,
  whole-word match), a mention opens that profile, or Search if the handle is not
  in the loaded profile set.
- Reply threads are flat: a reply shows under its post and its author can delete
  it. Nested replies (`comments.parent_id`) exist in the schema but no screen
  uses them, so the app does not pretend to offer them.
- Search across people and posts, with the query debounced and stale responses
  discarded.

**People**
- Follow / unfollow, follower and following counts, profiles with avatar, cover,
  name, handle and bio.
- Block / unblock. Blocking is enforced by a restrictive policy on `posts` and
  `comments`, so a blocked author's rows are unreadable rather than hidden in the
  UI, and Settings → Blocked accounts is where you undo it.
- Report a post, a profile or a reply, with the reasons the `reports` table
  accepts. Duplicate reports are a no-op. Admins get a queue.

**Messages**
- One-to-one conversations, 1:1 only. New message from the picker or from a
  profile, unread badges, mark-as-read on open.
- Realtime delivery. A message for a conversation the client has never loaded
  triggers a fetch of that conversation before it is inserted, so a brand new
  chat does not swallow the first message.

**Live**
- Go live with Daily.co WebRTC. The stream is a `live_sessions` row, which is what
  the Watch tab lists, so a live stream is discoverable while it runs.
- The Daily API key never reaches the client: `daily-token` authenticates the
  caller from their Supabase JWT and decides owner-versus-viewer from the session
  row. A viewer cannot get a host token.

**Local and Marketplace**
- Business and community listings, owner-scoped, public read.
- Marketplace listings with a price in dollars.
- Publishing a business costs a one-off listing fee, charged through Stripe
  before the row is inserted. A trigger refuses `paid = true` unless a verified
  payment for that owner exists, so the flag cannot be self-asserted.

**Money**
- Two products, both one-off payments: `sqawk_premium` (a badge, not a
  subscription) and `business_listing`.
- The price lives only in the `create-payment-intent` edge function. The client
  asks the server what a product costs and sends a product *name*, never an
  amount.
- Exactly one path sets `is_premium = true`: the server verifies the PaymentIntent
  with Stripe, checks it belongs to the caller and to that product, then calls
  `grant_premium_entitlement`. A Stripe webhook covers the case where the app dies
  after the card is charged. Every verified charge is recorded in
  `product_purchases`, which is what Settings → Purchases shows.

**Account**
- Sign up, sign in, password reset by email link, change password.
- Delete account: removes the auth user (the schema cascades) and best-effort
  removes the user's stored media.

## What is deliberately not here

Stated so nobody discovers it by tapping:

- **No push notifications.** Notifications exist inside the app (the bell in the
  home header); there is no APNs/FCM delivery, so nothing arrives when the app is
  closed.
- **No in-app purchase.** Premium is a Stripe card payment, not a Google Play or
  App Store purchase. That is why the Android build is a sideloaded APK and the
  iOS build is an unsigned `.ipa`.
- **No video posts, no GIFs, no stories.** Post media is a single image.
- **No DMs beyond 1:1**, no group chat, no message attachments.
- **No friend requests.** The social graph is follow-based, which is why the old
  Friends and Groups screens were removed instead of being left empty.

---

## Repository layout

```
mobile/                 Expo app
  src/screens/          one file per screen (feed, search, watch, local, ...)
  src/components/       PostCard, ReportSheet, EditPostModal, RichText, BlueCheck
  src/context/          AuthContext (session + profile), AppContext (data + actions)
  src/lib/              supabase client, payments, media upload, stripe
supabase/migrations/    numbered, idempotent SQL; apply in order
supabase/functions/     Deno edge functions (daily-token, create-payment-intent, stripe-webhook)
supabase/tests/         Postgres + PostgREST harness that runs the migrations and RLS suites
.github/workflows/      Android APK and unsigned iOS IPA builds
finalize-production.sh  operator script: secrets, migrations, functions, builds
docs/SIDELOADING.md     installing the APK and the unsigned IPA
AGENTS.md               conventions and traps for anyone changing this code
```

## Running it

Prerequisites: Node 20, a Supabase project, and (for payments) a Stripe account.

```bash
cd mobile
npm install --legacy-peer-deps
```

Create `mobile/.env`:

```
EXPO_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_...
EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_...   # optional
```

A build without the Supabase values does not crash — it starts and says the
backend is not configured. A build without the Stripe key works everywhere except
the purchase flows, which say payments are not configured.

```bash
npx expo start          # during development
npx expo export --platform android --output-dir /tmp/out   # what CI bundles
```

`expo export` is the check that matters. A syntax check only proves a file parses;
it does not resolve imports, so a wrong relative path passes and then breaks the
release build.

### Backend

Apply the migrations in order (SQL editor, or `supabase db push`), then deploy the
functions:

```bash
supabase functions deploy create-payment-intent
supabase functions deploy daily-token
supabase functions deploy stripe-webhook --no-verify-jwt
```

Secrets:

```bash
supabase secrets set STRIPE_SECRET_KEY=sk_live_... STRIPE_PUBLISHABLE_KEY=pk_live_... DAILY_API_KEY=... STRIPE_WEBHOOK_SECRET=whsec_...
```

`--no-verify-jwt` is correct and necessary for `stripe-webhook` only: Stripe cannot
send a Supabase JWT, so the platform check would reject every delivery.
Authentication there is Stripe's signature. Do **not** copy the flag to
`create-payment-intent`, which identifies the caller *from* their JWT.

### One command

`./finalize-production.sh` does the lot: it links the Supabase project, stores the
Stripe secrets, applies the migrations, deploys all three functions, finds or
creates the Stripe webhook restricted to `payment_intent.succeeded`, stores the
webhook signing secret, sets the build-time values as GitHub Actions secrets and
dispatches both builds.

Test with `sk_test_` keys and card `4242 4242 4242 4242` first, then run it again
with live keys.

## Builds and releases

- **Android**: `.github/workflows/android-build.yml` produces a release APK on
  every push to `main` that touches `mobile/`, and publishes it to a GitHub
  Release.
- **iOS**: `.github/workflows/ios-build.yml` builds with
  `CODE_SIGNING_ALLOWED=NO`, packages `Payload/` into a zip renamed `.ipa`, and
  attaches it to the same release. Sideloading tools sign it at install time. See
  [docs/SIDELOADING.md](docs/SIDELOADING.md).

The release tag is the app version: bump `expo.version` in `mobile/app.json` and
the next build publishes `v<version>`. The Android workflow creates the release
and owns the tag; the iOS workflow waits for a release whose tag points at its own
commit and then attaches the IPA. Shipping a second time from an already-tagged
version fails the build rather than overwriting the existing release.

## When the app cannot reach the backend

The build bakes the Supabase URL and publishable key into the bundle, so a wrong
pair produces an app that installs, opens, and fails every request. The build now
asks the project whether it accepts the key (`/auth/v1/health`) and whether the
schema it needs is there (`GET /rest/v1/posts?select=id&limit=1` must not 404), and
fails if either answer is wrong — a green build proves nothing on its own.

Probe a key against `/auth/v1/health` or `posts`, never against `profiles`: every
RLS-protected table answers `401 permission denied` for a valid key, which reads
exactly like a rejected key and sends you looking in the wrong place.

If you are holding an APK that shows an empty timeline and cannot sign in:

1. Open the project dashboard, `Project Settings -> API`.
2. Copy the Project URL and the publishable (`sb_publishable_…`) key **from the
   same page**, so they cannot belong to different projects.
3. Check the pair before rebuilding:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' "$URL/auth/v1/health" -H "apikey: $KEY"
   ```

   `200` means the app will reach the database; `401` means one of the two is
   from a different project or was rotated.
4. Set the three build secrets, then dispatch a build:

   ```bash
   gh secret set EXPO_PUBLIC_SUPABASE_URL --body "$URL" --repo jvoidial/voidbook
   gh secret set EXPO_PUBLIC_SUPABASE_ANON_KEY --body "$KEY" --repo jvoidial/voidbook
   gh secret set EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY --body pk_live_… --repo jvoidial/voidbook
   gh workflow run android-build.yml --repo jvoidial/voidbook
   gh workflow run ios-build.yml --repo jvoidial/voidbook
   ```

5. Apply the migrations to that same project and deploy the edge functions. A
   build against a database missing `013_post_audience.sql` serves a feed whose
   audience settings do nothing.

   A client key cannot run DDL — PostgREST has no path to it, and a `sb_secret_…`
   key does not change that — so this needs a Management API token, a database
   connection string, or the SQL editor. `scripts/upgrade-db.sh` takes the first
   two, works out what is pending, applies it, and reads the tables back:

   ```bash
   ./scripts/upgrade-db.sh --dsn 'postgresql://…'                      # connection string
   ./scripts/upgrade-db.sh --pat sbp_… --ref <project> --deploy-functions
   ```

   By hand, in the SQL editor: `cat supabase/migrations/*.sql` has been verified to
   apply to an empty database as one script.

   ```bash
   cat supabase/migrations/*.sql > /tmp/sqawk-schema.sql
   ```

   `select id, name from storage.buckets` should list `avatars` and `post-media`
   afterwards — that is migration 005 doing its job.

Never paste a `sk_live_…`, `service_role`, `sb_secret_…` or `sbp_…` token into a
chat, an issue or a commit. They go straight into `supabase secrets set` or
`gh secret set`. A key that has been posted anywhere public is compromised even if
the message is later deleted, and must be rolled.

## Tests

The SQL suites run against a real Postgres with the Supabase surface stubbed
(`auth.uid()`, the `authenticated`/`anon` roles, PostgREST-style policies):

```bash
./supabase/tests/run.sh     # needs Docker
```

They are written to fail on the unfixed schema: the blocking and audience suites
have been checked against the older policies to confirm the policy is what makes
them pass. A suite that passes both before and after a change proves nothing.

`run.sh` also runs `supabase/tests/client_schema_audit.py`, which compares every
table, column, insert key and RPC named in `mobile/src` with the migrated
database. PostgREST answers a query for a missing column with
`{ data: null, error }` instead of throwing, so such a typo shows up as a blank
screen rather than a crash. You can run it on its own against any migrated
database:

```bash
./supabase/tests/client_schema_audit.py --dsn postgres://postgres@localhost:5432/sqawk
```

Edge functions type-check with Deno:

```bash
deno check supabase/functions/*/index.ts
```

## Package identifiers

`mobile/app.json` → `android.package` and `ios.bundleIdentifier` must stay
`com.voidial.voidbook`. Changing the identifier makes an installed app a different
app: Android refuses it as an update, iOS installs it alongside. The display name
is `SQWAK.app`; only the identifier is frozen.

## Palette

Black `#000`, surface `#111`, borders `#2A2A2A`, text `#FFF`, muted `#888`,
links `#1D9BF0`, and red `#FF4444` for the like button and destructive actions.
Nothing else. There is no light mode and no theme switch, because the theme is the
brand.

## Licence

No licence file is included, which means all rights are reserved by default.
