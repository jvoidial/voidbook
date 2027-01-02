# AGENTS.md — sqawk

Expo 51 / React Native Android app + Supabase backend. Hosted at `github.com/jvoidial/voidbook` (the GitHub path keeps its historical name; the product is sqawk).
The app ships as **sqawk**, a strict black-and-white social client.

## Layout

- `mobile/` — the app. `mobile/src/` holds `screens/`, `components/`, `context/`, `lib/`.
- `mobile/src/screens/auth/` — Welcome, SignIn, SignUp, ResetPassword.
- `supabase/migrations/` — numbered SQL, applied in order. Every migration from
  `007` on is written to be re-runnable; `001` is **not** — it creates the base
  tables with a bare `create table`, so replaying it against a populated database
  dies on `relation "profiles" already exists`. `scripts/upgrade-db.sh` therefore
  checks `to_regclass('public.profiles')` first and replays `007` onwards on a
  populated project, everything on an empty one.
- `supabase/functions/daily-token/` — Deno edge function that mints Daily.co room
  tokens. Deploy with `supabase functions deploy daily-token` after
  `supabase secrets set DAILY_API_KEY=...`.
- `supabase/functions/create-payment-intent/` — Deno edge function that creates a
  Stripe Customer + PaymentIntent for Premium. Deploy with
  `supabase functions deploy create-payment-intent` after
  `supabase secrets set STRIPE_SECRET_KEY=... STRIPE_PUBLISHABLE_KEY=...`.
- `supabase/functions/stripe-webhook/` — Deno edge function that grants Premium
  when Stripe reports `payment_intent.succeeded`. Deploy with
  `supabase functions deploy stripe-webhook --no-verify-jwt` after
  `supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_...`. See
  "Premium is granted only by a verified payment" for why the flag is needed and
  why it must not be used on `create-payment-intent`.
- `supabase/tests/` — a reproducible Postgres + PostgREST harness. `./supabase/tests/run.sh`
  applies every migration, runs the RLS tests and the supabase-js e2e. Needs Docker.
- `.github/workflows/android-build.yml` — release APK on push to `main` (paths: `mobile/**`).
- `.github/workflows/ios-build.yml` — unsigned `.ipa` for sideloading on push to
  `main` (paths: `mobile/**`). Builds with `CODE_SIGNING_ALLOWED=NO` and packages
  `Payload/` into a zip renamed `.ipa`, so it needs no Apple account or secrets and
  no longer skips itself when signing secrets are absent. The sideloading tool
  signs it at install time; see `docs/SIDELOADING.md`.

## Release tags must not use `github.run_number`

`github.run_number` counts **per workflow**, so it resets to 1 whenever a workflow
is split, renamed or added. That made the release step re-publish the existing
`v1.0.1` release and clobber its asset instead of creating a new one — the APK
looked missing from the Releases tab even though the build succeeded.

The tag is the app version, read from `mobile/app.json`:

```bash
version=$(node -p "require('./mobile/app.json').expo.version")
tag="v$version"
```

The previous rule counted `v1.0.*` from the remote and ignored `app.json`, which
is how the tree came to say 1.1.0 while releases were still numbered `v1.0.x`.
Two consequences to keep in mind:

- **Bump `expo.version` to ship.** If the tag already exists at a different
  commit, the workflow fails and says so, rather than overwriting that release's
  assets. Also bump `android.versionCode` and `ios.buildNumber`: Android refuses
  to install a build whose versionCode does not increase.
- A re-run of the same commit finds the tag pointing at `GITHUB_SHA` and reuses
  it, so the iOS asset attached to that release is not orphaned.

Keep the `if: github.ref == 'refs/heads/main'` guard on the release step: without
it a `workflow_dispatch` on a feature branch would publish a release.

### Only Android creates the tag

Both workflows attach assets to **one** release, and auto-increment is racy across
two workflows: if each computed `newest + 1` independently they would land on
different releases, because Android creates its tag mid-run while iOS is still
building. So the roles are split:

- **Android owns the tag.** It creates the release (about 10 minutes in) and
  uploads the APK.
- **iOS waits** for a release whose tag points at *this commit* (any
  `v<major>.<minor>.<patch>` tag, not just `v1.0.*`), then attaches the
  IPA with `softprops/action-gh-release` and the same `tag_name`. It never creates
  a tag. Waiting on the commit — not just "the newest release" — stops a previous
  version's release being matched. The search covers every recent release, not only
  the newest: if a later version's release lands while this job is still building, a
  newest-only search would never match, would burn its full 30 minutes, and would
  leave that version published as an APK with no IPA.
- The iOS workflow needs `permissions: contents: write` for this. It is not
  optional; the asset upload 403s without it.

Android reuses the newest tag when that tag already points at the current commit,
so re-running a workflow does not bump the version or orphan the other asset.
Ordering is by build duration, not by `needs:`; the two workflows are independent
and iOS is the slower one, so it always arrives second.

## A migration that can be replayed must not resurrect a removed function

`scripts/upgrade-db.sh` replays every migration from `007` onwards on a populated
database. So `009`, which originally created the ungated `activate_premium()`,
kept putting it back long after `010` dropped it — and it came back with its
grants, `anon` included. On 2027-01-02 the live project had a working free unlock:
`rpc('activate_premium')` returned 204 and set `is_premium = true` for any
signed-in caller. `009` now only *drops* the function, and `017` clears existing
copies and asserts the invariant (no `SECURITY DEFINER` function that grants a
privilege column may be executable by `anon`/`authenticated`).

The rule: when a later migration removes something an earlier one creates, edit
the earlier migration as well. Delete-only, never leave a `create` behind.

## Release signing must be stable, or every update requires an uninstall

Android refuses to install a package signed by a different certificate over an
existing one. The workflow used to generate a throwaway keystore per run, so every
release APK was a new signer and "update" meant "uninstall first". It now reads
`ANDROID_KEYSTORE_B64` / `ANDROID_KEY_ALIAS` / `ANDROID_KEYSTORE_PASSWORD` /
`ANDROID_KEY_PASSWORD` from repository secrets and falls back to a throwaway key
(with a build warning) when they are absent. `scripts/setup-signing.sh` generates
that key on the owner's machine and uploads the secrets; the key itself is never
committed. Losing it means no further in-place updates for installed users.

## PostgREST embeds need a disambiguation hint

`posts` reaches `profiles` by two paths — the direct `author_id` FK **and** a
many-to-many path through `likes`/`bookmarks`/`reposts` — so
`.select('*, author:profiles(*)')` fails the whole query with
`PGRST201 (Could not embed because more than one relationship was found)`.
Always name the column or constraint:

```js
supabase.from('posts').select('*, author:profiles!author_id(*)')
```

The same trap breaks `SearchScreen` and the feed; a failed embed returns
`{ data: null, error }` rather than throwing, so it reads as "no posts" /
"Unknown" instead of an error.

## Sign-up is open to the world, so it does not use email at all

`mailer_autoconfirm` is **true**: signing up returns a session immediately and no
confirmation mail is sent. That is deliberate, because there is no custom SMTP here
and the built-in sender is capped at **2 messages an hour for the whole project** —
the third sign-up in an hour used to be refused with
`429 over_email_send_rate_limit`, and no account was created. The Management API
refuses to raise that limit without SMTP: *"Custom SMTP required to configure
SMTP_SENDER_NAME or RATE_LIMIT_EMAIL_SENT."* So the choice is confirmation-with-mail
(two users an hour) or instant sign-up with unverified addresses. The project runs
the second.

What that costs: an address is not proven to belong to the person who typed it, so
"email" is a display string, not an identity. Handles are still unique and the
privilege columns are still guarded, so this does not hand out any authority.

Password reset is the remaining casualty: `resetPasswordForEmail` needs mail, so it
hits the same 2-per-hour cap and usually answers `429`. Adding SMTP and then raising
`rate_limit_email_sent` beside it fixes reset, and would let confirmation be turned
back on — at which point `SignUpScreen`'s "confirm your email" branch becomes live
again instead of dead code.

The client half matters too: with confirmation on, `signUp` returns **no session**,
so nothing switches the navigator over and the form sits there looking like the
button did nothing. `SignUpScreen` therefore tells the user to check their inbox
and returns them to Sign in when `data.session` is null.

`sqawk://confirm` and `sqawk://reset-password` must stay in the Redirect URLs
allow-list (`uri_allow_list`), or the emailed link lands somewhere the app can
never see.

## Realtime only delivers the changed row

A `postgres_changes` payload contains the inserted row, nothing else. When a
message arrives for a conversation the client has never loaded (a brand new
chat), there is no conversation to append it to, so `AppContext` refetches that
conversation by id before inserting. RLS makes this safe: a non-participant's
fetch returns nothing and the message is dropped.

## Stripe is optional to build, but Premium needs a payment to unlock

`src/lib/stripe.js` reads `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY`. With no key the
app skips `StripeProvider` and the purchase flows say payments are not
configured — they do **not** grant an entitlement they cannot verify. The
`@stripe/stripe-react-native` config plugin must be passed `{}` — a bare string
crashes it on `props.merchantIdentifier`. Both build workflows pass
`EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` into the job env so the key is baked into
the bundle at build time; without that the shipped APK has no Stripe.

`src/lib/payments.js` holds the one PaymentSheet flow, shared by Premium and the
$1 business listing. `useStripe()` is context-free (it only wraps native
functions), so calling it outside `StripeProvider` is safe — it returns usable
methods and `payForProduct` short-circuits on the missing key instead.

Product prices live in the `create-payment-intent` edge function's `PRODUCTS`
table, never in the client: `{ product: 'business_listing' }` is a name, not an
amount, so a tampered request cannot buy Premium for a cent.

## Premium is granted only by a verified payment

There is exactly one path to `is_premium = true`, and it runs on the server:

1. The client calls `create-payment-intent` with a product name.
2. Stripe's sheet collects the card; the client gets back a PaymentIntent id.
3. The client calls the same function with `{ action: 'confirm', paymentIntentId }`.
4. The function retrieves the intent from Stripe and checks it is `succeeded`,
   that its `supabase_user_id` metadata is the caller, and that its `product` is
   `sqawk_premium`. Only then does it call `grant_premium_entitlement` with the
   service role key.

`grant_premium_entitlement` has `EXECUTE` revoked from `anon` and
`authenticated`, so PostgREST cannot reach it — otherwise it would be as open as
the RPC it replaced. `premium_purchases.payment_intent_id` is the primary key, so
a replayed confirm is a no-op rather than a second grant.

This closed a real hole: migration 009 shipped `activate_premium()`, which
granted Premium to any signed-in caller with no payment at all. Migration 010
drops it. Do not reintroduce a client-callable entitlement grant.

### The webhook is a second, independent path

Step 4 is the only path the *client* can trigger, and it is enough for a normal
purchase. It is not enough on its own: if the app is closed, crashes, or loses
network after Stripe charges the card but before step 4 runs, the money is taken
and Premium is never granted. `stripe-webhook` closes that gap. Stripe delivers
`payment_intent.succeeded` and retries on failure, so the grant happens anyway.

It grants through the same `grant_premium_entitlement`, so the idempotency
argument still holds: whichever of the two paths arrives second is a no-op.

The webhook is deployed with `--no-verify-jwt` and that is load-bearing:

- Stripe cannot send a Supabase JWT, so the platform check would reject every
  delivery with 401 and no payment would ever be granted.
- Authentication is Stripe's signature instead — `constructEventAsync` against
  `STRIPE_WEBHOOK_SECRET`, checked before the body is parsed.
- **Do not add this flag to `create-payment-intent`.** That function identifies
  the caller *from* the JWT; disabling verification there removes the check that
  ties a Stripe customer to a real user. The two functions need opposite settings,
  which is why the flag belongs on the deploy command and not in a shared config.

Both functions are reachable without a JWT by design; neither trusts the request
body for identity or price.

### The price is server-side, and it is a one-off

`PRODUCTS` in `create-payment-intent` is the only place a price exists.
`{ action: 'products' }` returns that table so the app can *display* the figure
without hardcoding it; the charge is still built from `PRODUCTS`, never from the
request. A price edit is therefore one line here, not a client change that has to
stay in step with what is charged.

It is a **one-time payment**, not a subscription: there is no Stripe price, no
recurring charge and nothing to cancel. The copy in `PremiumModal` must say so —
it used to read "$8/month" and "cancel any time", which described a subscription
the code never created.

### Edge function imports

Use `npm:` specifiers (`npm:stripe@16`, `npm:@supabase/supabase-js@2`), not
`https://esm.sh/...`. The `esm.sh` imports were resolved at cold start, so an
esm.sh hiccup returned an opaque `WORKER_ERROR` for every request instead of a
JSON error — that is what `stripe-webhook` was doing in production. `Deno.serve`
also wraps the handler in a `try/catch` for the same reason: a crash should answer
with a JSON 500 the logs explain, not a blank worker error.

`deno check supabase/functions/*/index.ts` type-checks all three functions; run it
before deploying, because `supabase functions deploy` does not.

### The sales ledger is separate from the entitlement

`product_purchases` (migration `012`) records one row per verified PaymentIntent,
for every product, written only by the two edge functions with the service role.
`premium_purchases` is *not* that table: its primary key on the intent id is what
makes a replayed grant a no-op, so it is an entitlement record and holds Premium
only. Reading receipts from it alone hid the $1 listing fee.

The `$1` business listing used to be recorded nowhere server side — the client
sent `businesses.paid: true` and nothing checked it, the same class of bug as
`activate_premium()`. `protect_business_paid` now rejects a `paid` write unless a
`business_listing` row exists for that owner, so the flag means "a payment was
verified" instead of "the client said so".

## What the live project needs, and how it fails when it is missing

Edge functions report a missing secret instead of failing obscurely: they answer
`500 { error: "server_misconfigured", detail: "<NAME> not set" }`, and
`mobile/src/lib/functions.js` lifts `detail` out of a FunctionsHttpError so the
screen can say "DAILY_API_KEY not set" rather than "non-2xx status code".

| secret | without it |
| --- | --- |
| `STRIPE_SECRET_KEY` | `create-payment-intent` answers 502 `stripe_request_failed`; no purchase can start |
| `STRIPE_WEBHOOK_SECRET` | `stripe-webhook` answers 500 misconfigured; a charge whose client-side confirm never ran grants nothing |
| `DAILY_API_KEY` | `daily-token` answers 500 misconfigured; no live stream can start |

The Stripe key expires. A key that worked at deploy time can answer
`Expired API Key provided` months later, and the app reads that as a failed
purchase — so `curl` the balance endpoint before blaming the client.

The webhook endpoint in Stripe must point at
`https://<ref>.supabase.co/functions/v1/stripe-webhook` and subscribe to
`payment_intent.succeeded` only. An endpoint subscribing to every event works,
but it delivers hundreds of event types to a function that handles one.

## Production setup

`finalize-production.sh` is the operator script. It takes every value from the
environment when it is set and prompts with hidden input otherwise, then:

1. stores `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` and `DAILY_API_KEY` as
   Edge Function secrets (through a 0600 temp file that is overwritten on exit);
2. applies the migrations with `supabase db push`;
3. deploys all three functions, with `--no-verify-jwt` on `stripe-webhook` only;
4. finds the Stripe webhook for `…/functions/v1/stripe-webhook` and **limits it to
   `payment_intent.succeeded`**, or creates it, then stores the returned signing
   secret as `STRIPE_WEBHOOK_SECRET`. Without that secret every delivery fails
   signature verification and the safety-net path is dead;
5. sets `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` and
   `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` as Actions secrets — they are compiled
   into the bundle, so a build without them ships an app with no backend;
6. dispatches both workflows with `workflow_dispatch` rather than pushing an
   empty commit, because they filter on `paths: mobile/**` and an empty commit
   would not match.

The old webhook endpoint was subscribed to `*`, which posts every event in the
account to the function for no reason.

## Android package name is frozen

`mobile/app.json` → `android.package` and `ios.bundleIdentifier` must stay
`com.voidial.voidbook`. Changing it breaks in-place updates for existing
installs (Android rejects a differently-signed/signed-differently package as an
update; iOS treats it as a new app). The **display** name is `SQWAK.app`; only
the identifier is locked. Do not "clean up" the identifier to match the brand.

## Validation: do not trust a syntax check

`esbuild` only proves a file *parses*. It does not resolve imports, so a bad
relative path (`../context/X` from inside `screens/auth/`) passes esbuild and
then fails the CI release bundle with
`Unable to resolve module ...`. That exact mistake broke a build once.

Before pushing, run the real bundler — this is the same step CI runs:

```bash
cd mobile && npx expo export --platform android --output-dir /tmp/expout && rm -rf /tmp/expout
```

For a fast check while editing, resolve every import specifier against the
filesystem (relative -> real file, bare -> `node_modules/<pkg>` exists).

## `posts.audience` is enforced by a restrictive read policy

The column has always held `public | followers | private`, but until migration
`013` the policy was `audience = 'public' or author_id = auth.uid()`, so choosing
"followers" made a post visible to nobody but its author. The composer offered a
control that silently made the post private.

`posts_read_audience` now resolves all three cases, including the follow check.
`comments_read_all` was `using (true)`, which leaked the reply text on a
restricted post; `comments_read_post` defers to the post policy instead of copying
its rules (`exists (select 1 from posts p where p.id = comments.post_id)` runs
under the caller's RLS). Copying the audience rules into the comment policy would
drift the moment the post policy changed.

`likes` and `reposts` stay `using (true)` on purpose: a row is a pair of ids, and
restricting them would make the feed's counter query lose rows silently.

## Client queries are checked against the schema, not against memory

PostgREST returns `{ data: null, error }` for a missing column, so a typo reads as
"no posts" instead of failing loudly. `supabase/tests/client_schema_audit.py`
compares every `.from()` / `.select()` column / `.eq('col')` / insert key / `.rpc()`
in `mobile/src` with the database that `run.sh` just migrated, and exits with the
number of problems. Run it after any migration or query change; `run.sh` runs it
for you.

## Supabase conventions

- **RLS cannot restrict columns.** A policy of `using (auth.uid() = id)` lets a
  user write *every* column of their own row. Privilege columns (`is_admin`,
  `is_verified`, `is_premium`) are therefore protected by a `BEFORE INSERT OR
  UPDATE` trigger that rejects changes unless the caller is already an admin or
  the write comes from a trusted context (`auth.uid() is null`, i.e. service
  role / SQL editor). See `006_premium_and_admin.sql`.
  - Guard **INSERT as well as UPDATE**. `profiles_insert_self` is
    `with check (auth.uid() = id)`, so a user whose row is missing can insert a
    replacement, and `insert .. on conflict do update` (an upsert) reaches both
    paths. A guard on UPDATE alone leaves those open.
  - Guard **every** column the UI trusts. `verified` predates `is_verified` and
    is still read by the badge; omitting it allows self-verification through
    `update({ verified: true })`.
- **Test trigger logic against a real Postgres, not by reading it.** The guard
  has been exercised with `docker run postgres:16-alpine` plus a small harness
  that recreates the `auth` schema, `auth.uid()` and the RLS policies, then runs
  the actual migration and an attack matrix as the `authenticated` role. Run the
  matrix against both the old and new migration: a green test proves nothing
  unless it fails on the unfixed version.
- Inside a `SECURITY DEFINER` function, `current_user` is the function **owner**,
  not the caller. Never use it to decide whether a caller is trusted — the test
  always passes. Use `auth.uid()`.
- Cross-user writes that RLS forbids (e.g. an admin verifying someone) go through
  a narrow `SECURITY DEFINER` RPC that re-checks authorisation inside itself.
  Example: `admin_set_verified`.
- Deep links: `detectSessionInUrl` is `false` in `lib/supabase.js`, so the SDK
  never raises its own `PASSWORD_RECOVERY` event. Detect recovery from
  `type=recovery` on the incoming URL instead (`parseAuthUrl` in `AuthContext`).
- `profiles.verified` predates `is_verified`. The UI reads both via
  `components/BlueCheck.js` so a badge cannot vanish when one column lags.
- Notifications are produced by **database triggers** (`007_notifications.sql`),
  not by the app. A trigger fires for every writer and cannot be skipped by a
  client that forgets to call it. Any new notifiable action needs a trigger here
  as well as a `kind` string the UI knows.
- Those trigger functions must be `SECURITY DEFINER`: `notif_own` is
  `using (auth.uid() = user_id)`, so the acting user cannot insert a row owned
  by the recipient. Each one also swallows its own errors, because a failed
  notification must never roll back the like/comment/follow that caused it.
- `notifications.target_id` is polymorphic: for `like`/`comment` it holds the
  **post** id, for `follow` it holds the **follower** id. The UI must branch on
  `kind` before using it as a navigation target.
- **Counters are derived, not columns.** `likes`, `shares` and comment counts are
  computed on the client by counting rows in `likes`/`reposts`/`comments`. The
  `posts.likes` and `posts.shares` columns are legacy and may be stale, so never
  render them directly, and never spread a whole `posts` row over a client post
  in the Realtime `UPDATE` handler (it would clobber the real counts).
- **A user action lives in a table keyed by that user**, never as a write to
  someone else's row. `posts_update_self` is `using (auth.uid() = author_id)`, so
  the old "Echo" (which did `update posts set shares = shares + 1`) was silently
  rejected by RLS on any post you did not author. Echo is now a row in `reposts`
  (migration `008`), with a `SECURITY DEFINER` trigger keeping `posts.shares` in
  step. Model any new toggle the same way.
  - **Local / Marketplace tables** live in `009`. `businesses`, `communities` and
    `marketplace_listings` are all owner-scoped: `select` is public, writes are
    `auth.uid() = owner_id` (or `provider_id` for listings). The client embeds the
    provider with `select('*, provider:profiles(*)')`, so the FK must be named
    `provider_id` for that alias to resolve.
  - **There is no self-service privilege path, and there must not be one.**
    `protect_profile_privileges` rejects `is_premium` writes even inside a
    `SECURITY DEFINER` function, because `auth.uid()` still returns the caller
    there. The escape hatch is a transaction-local GUC,
    `app.allow_privilege_change`, which `grant_premium_entitlement` sets after it
    has verified a real payment; a client cannot set it through PostgREST. Do not
    add a function that sets the GUC on the caller's word — that is what
    `activate_premium()` was, and it shipped a free Premium unlock twice.

## Live streaming (Daily.co)

- RTC uses **Daily.co**, never LiveKit — LiveKit's Gradle/Kotlin integration broke
  the Android build. Packages: `@daily-co/react-native-daily-js`,
  `@daily-co/react-native-webrtc`, and the prebuild plugin
  `@daily-co/config-plugin-rn-daily-js` (declared in `app.json` `plugins`). Adding
  a package without its config plugin leaves the native side unlinked.
- The Daily **API key never reaches the client**. The app calls the `daily-token`
  edge function, which authenticates the caller from their Supabase JWT and mints
  a meeting token. Never embed `DAILY_API_KEY` in `EXPO_PUBLIC_*`.
- **A stream is a row in `live_sessions`** (migration `011`), written by
  `start_live_session(title, mode, room)` and closed by `end_live_session(room)`.
  The room row is what the Watch tab lists. Minting a Daily room without the row
  is why the tab used to be "coming soon": the room existed and nobody could find
  it. `LiveRoomScreen` ends the session on unmount, so a host leaving closes it.
- **`is_owner` is decided in `daily-token`, not by the caller.** The function
  looks the room up in `live_sessions` and gives owner rights only to its host; a
  viewer gets a plain participant token, and a viewer of an `ended` room gets
  `410 stream_ended`. The old code sent `is_owner: true` to everybody, which let
  any viewer mute the host or eject the room.
- `LiveRoomScreen` owns the call object lifecycle: create on mount, `leave()` then
  `destroy()` on unmount. `DailyMediaView` reads tracks from
  `participant.tracks.video.persistentTrack` (the top-level `participant.video`
  track is deprecated).
- Camera/mic permissions come from the `expo-camera` and `expo-image-picker`
  config plugins in `app.json` (`CAMERA`, `RECORD_AUDIO` on Android; the
  `NS*UsageDescription` keys on iOS). A feature needing the camera must be listed
  there or prebuild will not emit the permission.

## Reporting and blocking

Both are required by App Store Guideline 1.2, and both live in migration `011`.

- **Reporting goes through `report_content(kind, id, reason, details)`.** The RPC
  takes the reporter from `auth.uid()` and checks the target row exists, because
  `reports` is polymorphic (`target_kind` + `target_id`) and Postgres cannot
  foreign-key that. `unique (reporter_id, target_kind, target_id)` makes a second
  tap a no-op, so the RPC returns `false` rather than raising.
- **The reasons in `ReportSheet` must match the `reports.reason` check
  constraint.** A reason the constraint does not list fails the insert.
- **Blocking is enforced in RLS, not in the client.** `posts_hide_blocked` and
  `comments_hide_blocked` are **`as restrictive`** policies: they are ANDed with
  the permissive read policies, so a blocked author's rows are unreachable even
  for a client that skips the local filter. A permissive policy would not do
  this — permissive policies OR together.
- `blocks` is readable only by the blocker. The blocked user must not be able to
  see the row, which is why there is no `blocked_id = auth.uid()` read policy.
- The moderation queue is the Reports tab in `AdminScreen`; admins read every
  report through `reports_admin_read`/`reports_admin_update`.

## Deleting an account

`delete_my_account()` (migration `011`) deletes the caller's `auth.users` row and
nothing else, because everything else cascades from `profiles` (which references
`auth.users on delete cascade`). Do not hand-write a delete list: it drifts from
the schema. The one thing that does *not* cascade is storage, so the function
best-effort deletes objects under the user's folder first and swallows any error
there — an orphaned file is a smaller problem than an account the user cannot
remove. RLS alone could never do this: the profile policies only allow `UPDATE`.

## Reachable actions, and no invented data

- **Every action needs a destination.** Notifications were loaded and rendered
  but nothing linked to them, so they were unreachable; a bell in the home header
  is now the entry point. When adding a screen, check that something navigates to
  it and that pressing the row does the thing it names.
- **Report is only offered for other people.** `report_content()` rejects
  reporting your own post or profile, so a Report row on your own content can only
  produce an error. It is hidden there, and Delete/Edit take its place.
- **`editPost` needs a modal, not `Alert.prompt`.** `Alert.prompt` is iOS-only, so
  the editor is `EditPostModal` and works on both platforms.
- **Do not render a number that nothing maintains.** `posts.views` was rendered in
  the action bar but no such column exists, so it always displayed 0, and the
  profile showed a "Tokens" stat that nothing ever changed. Both are gone. Derive
  counters from their rows (`likes`, `reposts`, `comments`) or do not show them.
- **Hashtags and mentions are links.** `RichText` tokenises a post body once and
  gives `#tag` a Hashtag screen and `@handle` a profile. An unresolved handle
  opens Search pre-filled — `navigate('MainTabs', { screen: 'Search', params: {
  q } })`, because Search lives in the tab navigator.

## Nothing may blank the screen

A render-time throw unmounts the tree, which in a release build is a black screen
with no way out and no message. Two boundaries prevent that:

- `components/ErrorBoundary.js` `ErrorBoundary` sits **above** the providers in
  `App.js`, so even a crash inside `AuthProvider` is caught.
- `withScreenBoundary(Screen, 'Name')` wraps every route in `Navigator.js`, so a
  broken screen shows "This screen could not load" with Back and Try again while
  the tab bar keeps working. Wrap new screens there too — `component={X}` in the
  navigator must be `component={SafeX}`.

Blank is also reached without any crash: a list with no `ListEmptyComponent`
renders as empty space, and `x.name[0]` on a profile whose name is null throws.
So every list keeps its empty state, and first-letter avatars are written
`String(x.name || '?')[0].toUpperCase()`.

## Client conventions

- **`useAuth().user` is the Supabase auth user** (id, email, metadata only). It
  has **no** `name`, `handle`, `avatar_url` or `bio` — those live on the
  `profiles` row exposed as `useAuth().profile`. Reading `user.name` yields
  `undefined`, which renders blank names and a `'?'` avatar letter. Use
  `profile` for display fields and `user.id` for identity.
- **`push()` from a tab screen works and opens the parent stack's screen.** A
  tab's navigation helpers are `{ ...parentHelpers, ...ownHelpers }` (see
  `useNavigationHelpers`), so a tab screen inherits the root stack's `push`; and
  an action the tab router cannot handle bubbles up through `useOnAction`.
  `PostCard`, rendered in the Home tab, relies on this to `push('PostDetail')`.
  Use `push` for a new screen on top of the stack, `navigate` to reuse an
  existing one. (Verified against `@react-navigation/core` and `routers`, not
  assumed.)
- **Navigate across navigators by naming the target explicitly**, e.g. from a
  root-stack screen into a tab: `navigation.navigate('MainTabs', { screen:
  'Messages', params: {...} })`. `navigate('Messages')` from the stack finds
  nothing.
- **Mutations throw; callers must catch.** `deletePost`/`editPost`/`likePost`/
  `sharePost`/`toggleBookmark`/`toggleFollow`/`addComment` apply an optimistic
  update, roll it back, and rethrow on failure. A fire-and-forget call site
  (`onPress={() => deletePost(id)}`) therefore becomes an unhandled rejection —
  wrap it and surface the error. `PostCard` has a small `run(fn, title)` helper
  for exactly this.
- `useApp().ready` is false until the first load finishes. Screens that would
  otherwise flash an empty state or a "deleted" message on a cold start should
  gate on it and show an `ActivityIndicator` instead.
- Soft-deleted posts (`deleted_at is not null`) are filtered by RLS for *other*
  users but **not** for the author, so every client query and the Realtime
  `posts` handler must filter `deleted_at` too or the author sees their own
  deleted posts.
- Optimistic actions must **roll back and surface the error** when the write
  fails, not just `console.warn`. A silent failure shows the user a state the
  server never accepted.
- Do not show a success message for an action that does nothing. If a feature
  has no backend (e.g. reporting has no `reports` table), say it is unavailable
  rather than faking a "submitted" confirmation.

## Never

- Insert a plaintext password via SQL. Sign up through the app, then flip flags
  with an `UPDATE` keyed on the user's email.
- Commit `mobile/package-lock.json` unless reproducibility is explicitly wanted.
- Use colours other than the palette in `mobile/src/theme.js`
  (`#000` bg, `#FFF` text, `#1D9BF0` links, `#FF4444` like button only).
