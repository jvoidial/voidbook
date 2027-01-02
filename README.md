# sqawk

**sqawk is a social app for Android and iPhone: a strict black-and-white timeline,
replies, echoes, direct messages, live streams, a local business directory and a
small marketplace.** No advertising, no algorithm, no light mode.

It is not on the App Store or Google Play. You install it straight from this
repository: an APK for Android, an unsigned IPA for iPhone and iPad.

---

## Install it

### Android — download and tap

1. Open **[the latest release](https://github.com/jvoidial/voidbook/releases/latest)**
   and download the file ending in **`.apk`** (about 75 MB).
2. Tap the downloaded file. Android will say the app is from an unknown source —
   allow it once for your browser or file manager.
   *Settings → Apps → Special access → Install unknown apps* if it does not offer
   the switch.
3. Open **SQWAK.app**, create an account, and you are in.

Needs Android 7.0 or newer (API 24). Phones and tablets, portrait.

### iPhone and iPad — sideload the IPA

Apple only installs apps it has signed, so the download is an **unsigned `.ipa`**
that a sideloading tool signs with your own Apple ID at install time. No Apple
Developer account is needed to try it.

1. On a computer, install **[Sideloadly](https://sideloadly.io)** (or
   [AltStore](https://altstore.io)). Both are free.
2. On the iPhone, turn on *Settings → Privacy & Security → Developer Mode* and
   reboot when asked.
3. Connect the iPhone by cable, drop the release's **`.ipa`** into Sideloadly,
   enter your Apple ID, press Start.
4. Trust the developer once: *Settings → General → VPN & Device Management →
   your Apple ID → Trust*.

Needs iOS 14.0 or newer. A free Apple ID signs the app for **7 days**, after which
you re-sign the same way — your account and posts are on the server, so nothing is
lost. A paid Apple Developer account extends that to a year.

[docs/SIDELOADING.md](docs/SIDELOADING.md) has the same steps with more detail,
including what each error message means.

### Updating

Install the new release over the old one — your account, posts and messages live
on the server, not in the app.

Android may refuse with **"App not installed"** if the two APKs were signed with
different keys. That is a release-signing problem, not a bug in the app: run
`./scripts/setup-signing.sh` once (needs a JDK and the GitHub CLI) and every build
after it installs as an update. Until then, uninstall the old copy first.

---

## What you get

Everything below runs against a real database and was exercised end to end on the
live system — 55 checks, all passing.

| | |
| --- | --- |
| **Timeline** | Newest posts first, live updates, one photo, editing, deleting |
| **Audience** | Per-post `Anyone can see` or `Followers only`, enforced by the database |
| **Replies** | Threads under a post, authors can delete their own |
| **Echo** | Repost to your followers, with the original credited |
| **Likes, bookmarks** | One tap, optimistic, rolled back with a message if the write fails |
| **Profiles** | Avatar, cover, name, handle, bio, follower and following counts |
| **Follow, block** | A block hides that author's posts and replies *in the database* |
| **Direct messages** | 1:1 conversations, live delivery, unread badges |
| **Search** | People and posts, plus hashtags and @mentions as tappable links |
| **Notifications** | Likes, replies, follows and echoes, written by database triggers |
| **Live** | Go live with camera and microphone; viewers join from the Watch tab |
| **Local** | Business and community directory, owner-editable, public read |
| **Marketplace** | Listings with a price; a one-off $1 fee to publish a business |
| **Premium** | $8 once — a profile badge, no subscription, no renewal |
| **Reports** | Report a post, profile or reply; the admin sees a queue |
| **Account** | Password reset, change password, delete account and its media |

### Not in this version

Stated plainly, so nobody hunts for it:

- **No push notifications.** The bell in the app shows what happened while you
  were away; nothing arrives while the app is closed.
- **No in-app purchase.** Premium is a card payment through Stripe, which is why
  this is a sideloaded app rather than a store listing.
- **No video posts, GIFs or stories.** One photo per post.
- **No group chats.** Direct messages are 1:1.
- **No friend requests.** The social graph is follow-based.

---

## First run

Open the app, then **Sign up** with a name, a handle, an email address and a
password. That is the whole process — the account works immediately, there is no
confirmation email to wait for, and you land in the timeline ready to post.

The email address is not verified at sign-up, so treat it as a display detail
rather than a proof of identity. Handles are unique.

Forgotten password: **Sign in → Forgot password**, which emails a reset link that
opens the app directly.

## Premium

**$8, once.** Paid by card inside the app. It sets a badge on your profile and
appears in *Settings → Purchases*.

Only a payment can grant it. The entitlement is written on the server after Stripe
confirms the charge, so there is no free unlock in the app and no way to grant it
from a client. If the card is charged and the app dies before it hears back, the
Stripe webhook grants it anyway.

**Publishing a business costs $1**, charged the same way before the listing is
created. A listing cannot mark itself paid.

## Live streams

**Watch** tab → **Go live**, give the stream a title, choose video or audio, and
allow camera and microphone. The stream appears in Watch while it runs and other
people join it there. Video is carried by [Daily.co](https://daily.co); the API key
stays on the server.

A host can mute or remove participants. A viewer joins as a viewer: the token they
receive carries no host rights over someone else's stream.

---

## If something does not work

**"App not installed" when updating** — the old copy was signed with a different
key. Uninstall the old sqawk and install the new one, or run
`./scripts/setup-signing.sh` to fix it for every future release.

**The app opens to an empty timeline and cannot sign in** — the build in your hands
was pointed at a database it cannot reach. That is a build-configuration problem,
not an account problem. Check the pair:

```bash
curl -s -o /dev/null -w '%{http_code}\n' "$URL/auth/v1/health" -H "apikey: $KEY"
```

`200` means the app will reach the database; `401` means the URL and the
publishable key belong to different projects, or one was rotated. Probe
`/auth/v1/health` or `posts`, **never** `profiles`: row level security answers
`401 permission denied for table profiles` for a perfectly valid key, which reads
exactly like a rejected key.

**"Something went wrong" with a Try again button** — a screen hit an error the app
could not recover from by itself. Tapping it re-renders the screen; if the error
comes back, close and reopen sqawk. The line underneath is the exact message, which
is worth copying into a bug report.

**"The server has sent too many emails in the last hour"** when resetting a
password — sign-up needs no email, but a reset does, and the server still sends
through Supabase's built-in sender: a couple of messages an hour for the whole
project, often into spam. Add SMTP under *Project Settings → Authentication →
SMTP* and raise the rate limit beside it; that also makes confirmation emails
available again if you want them. See [Self-hosting](#self-hosting-the-backend).

**"Could not get a room token"** when going live — the `daily-token` function or
its `DAILY_API_KEY` secret is missing on the server. See *Self-hosting* below.

**The camera or microphone never prompts** — permissions are declared in
`mobile/app.json`, so a build made without them cannot request them at runtime.

---

## Self-hosting the backend

The app has no server of its own: the database *is* the backend. Supabase provides
Postgres with row level security, auth, storage, realtime and three Deno edge
functions; Stripe takes the money; Daily carries the video.

1. **Create a Supabase project**, then apply the migrations in order — SQL editor,
   `supabase db push`, or the script that works out what is pending:

   ```bash
   ./scripts/upgrade-db.sh --dsn 'postgresql://…'
   ./scripts/upgrade-db.sh --pat sbp_… --ref <project> --deploy-functions
   ```

   `cat supabase/migrations/*.sql` also applies to an empty database as one
   script. A client key cannot run DDL — PostgREST has no path to it — so this
   needs a Management API token, a connection string, or the SQL editor.

2. **Deploy the three functions** and their secrets:

   ```bash
   supabase functions deploy create-payment-intent
   supabase functions deploy daily-token
   supabase functions deploy stripe-webhook --no-verify-jwt

   supabase secrets set \
     STRIPE_SECRET_KEY=sk_live_… \
     STRIPE_PUBLISHABLE_KEY=pk_live_… \
     STRIPE_WEBHOOK_SECRET=whsec_… \
     DAILY_API_KEY=…
   ```

   `--no-verify-jwt` is correct for `stripe-webhook` **only**: Stripe cannot send a
   Supabase JWT, so the platform check would reject every delivery, and
   authentication there is Stripe's signature instead. Do not copy the flag to
   `create-payment-intent`, which identifies the caller *from* that JWT.

3. **Point a Stripe webhook** at `…/functions/v1/stripe-webhook` for the
   `payment_intent.succeeded` event, and store its signing secret as
   `STRIPE_WEBHOOK_SECRET`. Without it, a charge that arrives while the app is
   closed is never granted.

4. **Set the build-time values** as GitHub Actions secrets — they are baked into the
   bundle, so a wrong pair ships an app that installs and cannot talk to anything:

   ```bash
   gh secret set EXPO_PUBLIC_SUPABASE_URL      --body "$URL" --repo <owner>/<repo>
   gh secret set EXPO_PUBLIC_SUPABASE_ANON_KEY --body "$KEY" --repo <owner>/<repo>
   gh secret set EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY --body pk_live_… --repo <owner>/<repo>
   gh workflow run android-build.yml --repo <owner>/<repo>
   gh workflow run ios-build.yml     --repo <owner>/<repo>
   ```

   Both workflows check before building that the project answers
   `/auth/v1/health` and that `GET /rest/v1/posts` is not a 404, so a green build
   means a reachable database with the right schema.

`./finalize-production.sh` does all of it in one run — secrets, migrations,
functions, webhook, Actions secrets, both builds. Test with `sk_test_` keys and
card `4242 4242 4242 4242` first, then run it again with live keys.

Never paste a `sk_live_…`, `service_role`, `sb_secret_…` or `sbp_…` token into a
chat, an issue or a commit. They go into `supabase secrets set` or
`gh secret set`. A key posted anywhere public is compromised even if the message is
later deleted, and must be rolled.

---

## Development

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

```bash
npx expo start                                           # dev server
npx expo export --platform android --output-dir /tmp/out  # what CI bundles
```

`expo export` is the check that matters. A syntax check only proves a file parses;
it does not resolve imports, so a wrong relative path passes and then breaks the
release build.

Without the Supabase values the app starts and says the backend is not configured.
Without the Stripe key everything works except the purchase flows, which say
payments are not configured — they never grant an entitlement they cannot verify.

### Releases

A push to `main` touching `mobile/**` builds both platforms. The Android workflow
creates the release and owns the tag; iOS waits for a release whose tag points at
its own commit and attaches the IPA to it, so both assets land on one release.

The tag is the app version: bump `expo.version` in `mobile/app.json` (and
`versionCode`/`buildNumber`) or the build stops at `Compute release tag` instead of
overwriting an existing release.

### Tests

```bash
./supabase/tests/run.sh     # Postgres + PostgREST harness, needs Docker
deno check supabase/functions/*/index.ts
```

`run.sh` applies every migration and runs the RLS suites plus
`client_schema_audit.py`, which compares every table, column, insert key and RPC
named in `mobile/src` with the migrated database. PostgREST answers a query for a
missing column with `{ data: null, error }` instead of throwing, so such a typo
shows up as a blank screen rather than a crash.

The suites are written to fail on the unfixed schema. A test that passes before and
after a change proves nothing.

## Repository layout

```
mobile/                 Expo app
  src/screens/          one file per screen
  src/components/       PostCard, ReportSheet, EditPostModal, RichText, BlueCheck
  src/context/          AuthContext (session + profile), AppContext (data + actions)
  src/lib/              supabase client, payments, media upload, stripe
supabase/migrations/    numbered, idempotent SQL; apply in order
supabase/functions/     Deno edge functions
supabase/tests/         Postgres + PostgREST harness
.github/workflows/      Android APK and unsigned iOS IPA builds
scripts/                upgrade-db.sh, setup-signing.sh
docs/SIDELOADING.md     installing the APK and the unsigned IPA
AGENTS.md               conventions and traps for anyone changing this code
```

## Package identifiers

`mobile/app.json` → `android.package` and `ios.bundleIdentifier` must stay
`com.voidial.voidbook`. Changing the identifier makes an installed app a different
app: Android refuses it as an update, iOS installs it alongside. The display name is
`SQWAK.app`; only the identifier is frozen.

## Palette

Black `#000`, surface `#111`, borders `#2A2A2A`, text `#FFF`, muted `#888`, links
`#1D9BF0`, red `#FF4444` for the like button and destructive actions. Nothing else.
There is no light mode and no theme switch, because the theme is the brand.

## Licence

No licence file is included, which means all rights are reserved by default.
