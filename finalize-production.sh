#!/usr/bin/env bash
#
# finalize-production.sh — put SQWAK.app into production payments mode.
#
# Run this from a clone of jvoidial/voidbook, on the machine where you are
# logged into the Supabase CLI and the GitHub CLI. In Termux:
#
#   git pull
#   bash finalize-production.sh
#
# It does eight things:
#   1. Stores the Stripe and Daily.co keys as Supabase Edge Function secrets.
#   2. Applies the database migrations (011 adds reporting, live sessions and
#      account deletion).
#   3. Deploys all three Edge Functions, with the right JWT setting on each.
#   4. Points a Stripe webhook at stripe-webhook, subscribed to only the event it
#      handles, and stores its signing secret.
#   5. Stores the build-time values as GitHub Actions secrets.
#   6. Dispatches the Android and iOS builds.
#
# Every value can be supplied non-interactively through the environment, which
# is how this script is driven from CI or another script. Anything missing is
# prompted for with hidden input, so no key lands in the shell history or in
# `ps` output:
#
#   STRIPE_SECRET_KEY=sk_live_… \
#   STRIPE_PUBLISHABLE_KEY=pk_live_… \
#   STRIPE_WEBHOOK_SECRET=whsec_… \
#   SUPABASE_URL=https://<ref>.supabase.co \
#   SUPABASE_ANON_KEY=sb_publishable_… \
#   DAILY_API_KEY=… \
#   bash finalize-production.sh
#
# Nothing secret is written to disk beyond a temporary env file that is shredded
# on exit.

set -euo pipefail

REPO="jvoidial/voidbook"
BRANCH="main"
ANDROID_WORKFLOW="android-build.yml"
IOS_WORKFLOW="ios-build.yml"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[33m%s\033[0m\n' "$*" >&2; }
die()  { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

ask() { # ask <var-name> <prompt>   — hidden input, skipped if already set
  local var="$1" prompt="$2" value=""
  if [ -n "${!var:-}" ]; then return 0; fi
  printf '%s' "$prompt"
  read -rs value; echo
  [ -n "$value" ] || die "No value given for $var."
  printf -v "$var" '%s' "$value"
}

ask_plain() { # ask_plain <var-name> <prompt>
  local var="$1" prompt="$2" value=""
  if [ -n "${!var:-}" ]; then return 0; fi
  printf '%s' "$prompt"
  read -r value
  [ -n "$value" ] || die "No value given for $var."
  printf -v "$var" '%s' "$value"
}

# ── Temporary env file, removed no matter how we exit ──────────────
ENVFILE="$(mktemp "${TMPDIR:-/tmp}/sqawk-secrets.XXXXXX")"
chmod 600 "$ENVFILE"
cleanup() {
  # Overwrite before unlinking so the bytes are not left in free space.
  if [ -f "$ENVFILE" ]; then
    dd if=/dev/urandom of="$ENVFILE" bs=1024 count=1 conv=notrunc >/dev/null 2>&1 || true
    rm -f "$ENVFILE"
  fi
}
trap cleanup EXIT INT TERM

# ── 0. Preflight ───────────────────────────────────────────────────
say "Checking tools…"
command -v supabase >/dev/null || die "Supabase CLI not found. Install it: https://supabase.com/docs/guides/cli"
command -v gh       >/dev/null || die "GitHub CLI (gh) not found. Install it: https://cli.github.com"
command -v curl     >/dev/null || die "curl not found."
command -v python3  >/dev/null || die "python3 not found (used to parse the Stripe API responses)."
command -v git      >/dev/null || die "git not found."

[ -f supabase/functions/create-payment-intent/index.ts ] \
  || die "Run this from the repository root (supabase/functions/... not found)."

if ! supabase projects list >/dev/null 2>&1; then
  die "Not logged into the Supabase CLI. Run 'supabase login' first, then re-run this script."
fi
if ! gh auth status >/dev/null 2>&1; then
  die "Not logged into the GitHub CLI. Run 'gh auth login' first, then re-run this script."
fi

say "Updating repository…"
git pull --ff-only || warn "git pull failed; continuing with the current checkout."

# ── 1. Link the Supabase project (if not already) ──────────────────
if [ -f supabase/.temp/project-ref ]; then
  PROJECT_REF="$(cat supabase/.temp/project-ref)"
  say "Using linked Supabase project: $PROJECT_REF"
else
  say "Supabase project reference"
  printf 'Find it in your Supabase URL (https://supabase.com/dashboard/project/<REF>).\n'
  ask_plain PROJECT_REF 'Project ref: '
  supabase link --project-ref "$PROJECT_REF"
fi

# ── 2. Collect the keys ────────────────────────────────────────────
say "Stripe keys"
printf 'Stripe SECRET key (sk_live_… or sk_test_…). Input is hidden.\n'
ask STRIPE_SECRET_KEY 'STRIPE_SECRET_KEY: '
case "$STRIPE_SECRET_KEY" in
  sk_live_*|sk_test_*) : ;;
  *) warn "That does not look like a Stripe secret key (expected sk_live_/sk_test_)." ;;
esac

printf 'Stripe PUBLISHABLE key (pk_live_… or pk_test_…). Input is hidden.\n'
ask STRIPE_PUBLISHABLE_KEY 'STRIPE_PUBLISHABLE_KEY: '
case "$STRIPE_PUBLISHABLE_KEY" in
  pk_live_*|pk_test_*) : ;;
  *) warn "That does not look like a Stripe publishable key (expected pk_live_/pk_test_)." ;;
esac

say "Daily.co key (live streaming)"
printf 'Daily API key. It never reaches the app; only daily-token reads it. Hidden.\n'
ask DAILY_API_KEY 'DAILY_API_KEY: '

# The values the app build needs in order to reach Supabase at all. Without them
# the shipped app runs in "local-only mode": sign-in fails and every screen is
# empty, which is what a build with no .env looks like.
say "Supabase client values (baked into the app's .env)"
# The URL is derived from the project ref, so a typo cannot point the app at the
# wrong project.
if [ -z "${SUPABASE_URL:-}" ] && [ -n "${PROJECT_REF:-}" ]; then
  SUPABASE_URL="https://${PROJECT_REF}.supabase.co"
fi
if [ -z "${SUPABASE_URL:-}" ]; then
  ask_plain SUPABASE_URL 'SUPABASE_URL (https://<ref>.supabase.co): '
fi
printf 'Using %s\n' "$SUPABASE_URL"

# The anon/publishable key can be read from the CLI, which removes a copy-paste
# step from a phone terminal. Any CLI that cannot answer falls back to a prompt.
if [ -z "${SUPABASE_ANON_KEY:-}" ]; then
  SUPABASE_ANON_KEY="$(supabase projects api-keys --project-ref "$PROJECT_REF" 2>/dev/null \
    | awk '/anon/ {print $NF; exit}' || true)"
  case "$SUPABASE_ANON_KEY" in
    sb_publishable_*|eyJ*) : ;;
    *) SUPABASE_ANON_KEY='' ;;
  esac
fi
if [ -n "$SUPABASE_ANON_KEY" ]; then
  printf 'Using the anon key from the Supabase CLI.\n'
else
  printf 'Publishable/anon key for the app (sb_publishable_… or eyJ…). Hidden.\n'
  ask SUPABASE_ANON_KEY 'SUPABASE_ANON_KEY: '
fi
[ -n "$SUPABASE_ANON_KEY" ] || die "An anon key is required: the app cannot reach Supabase without one."

# The failure this guard exists for: the URL and the key from different projects.
# Everything else in this script then "succeeds" and the app it ships cannot make a
# single request. Never probe `profiles`: RLS answers 401 for a valid key too.
health="$(curl -s -o /dev/null -w '%{http_code}' "$SUPABASE_URL/auth/v1/health" \
  -H "apikey: $SUPABASE_ANON_KEY")"
[ "$health" = "200" ] || die "$SUPABASE_URL rejected that key (HTTP $health). Use the URL and the publishable key of the same project (Dashboard -> Project Settings -> API)."
say "Supabase answered: the URL and the key belong to the same project."

# Valid credentials for the wrong product are the other half of this failure: the
# VOIDASI project holds its own tables, so a sqawk build pointed at it installs
# and shows nothing. Require the table sqawk cannot run without.
schema="$(curl -s -o /dev/null -w '%{http_code}' "$SUPABASE_URL/rest/v1/posts?select=id&limit=1" \
  -H "apikey: $SUPABASE_ANON_KEY")"
[ "$schema" = "200" ] || die "$SUPABASE_URL has no readable 'posts' table (HTTP $schema). Wrong project, or the migrations were never applied. Run this script again after step 4 if you are setting it up for the first time."

# ── 3. Store the Edge Function secrets ─────────────────────────────
say "Setting Supabase Edge Function secrets…"
{
  printf 'STRIPE_SECRET_KEY=%s\n' "$STRIPE_SECRET_KEY"
  printf 'STRIPE_PUBLISHABLE_KEY=%s\n' "$STRIPE_PUBLISHABLE_KEY"
  printf 'DAILY_API_KEY=%s\n' "$DAILY_API_KEY"
} > "$ENVFILE"

supabase secrets set --env-file "$ENVFILE"

# ── 4. Apply the database migrations ───────────────────────────────
# 010 removed the ungated activate_premium RPC; 011 adds reports, live sessions
# and delete_my_account. `db push` applies them in order and is safe to re-run.
say "Applying database migrations…"
supabase db push

# ── 5. Deploy the Edge Functions ───────────────────────────────────
say "Deploying Edge Functions…"
supabase functions deploy create-payment-intent
supabase functions deploy daily-token
# `--no-verify-jwt` is required here and must not be copied to the others:
# Stripe cannot send a Supabase JWT, and the signature check is what
# authenticates the caller instead.
supabase functions deploy stripe-webhook --no-verify-jwt

# ── 6. Point Stripe at the webhook, with only the event it handles ──
# The grant for a completed Premium purchase normally comes from the app calling
# `action: 'confirm'`. This is the safety net for the case where the app is
# closed or loses network after the card is charged: Stripe retries, so the
# entitlement still lands. Without it a user can pay and get nothing.
WEBHOOK_URL="https://${PROJECT_REF}.supabase.co/functions/v1/stripe-webhook"
say "Configuring the Stripe webhook…"

stripe_api() { # stripe_api <method> <path> [form-body]
  local method="$1" path="$2" body="${3:-}"
  if [ -n "$body" ]; then
    curl -sS -X "$method" "https://api.stripe.com/v1${path}" \
      -u "$STRIPE_SECRET_KEY:" -d "$body"
  else
    curl -sS -X "$method" "https://api.stripe.com/v1${path}" -u "$STRIPE_SECRET_KEY:"
  fi
}

existing="$(stripe_api GET '/webhook_endpoints?limit=100')" || die "Could not reach the Stripe API."
# Only the event this function acts on. An endpoint subscribed to `*` makes
# Stripe post every event in the account to the function for no reason.
events_field='enabled_events[]=payment_intent.succeeded'

hook_id="$(printf '%s' "$existing" | python3 -c '
import json, sys
try:
    payload = json.load(sys.stdin)
except Exception:
    sys.exit(0)
for hook in payload.get("data", []):
    if hook.get("url") == sys.argv[1]:
        print(hook["id"])
        break
' "$WEBHOOK_URL")"

if [ -n "$hook_id" ]; then
  # Keep the endpoint but stop it receiving every event in the account.
  stripe_api POST "/webhook_endpoints/${hook_id}" "$events_field" >/dev/null \
    || warn "Could not restrict the events on $hook_id; check it in the dashboard."
  printf 'Reused the existing endpoint %s and limited it to payment_intent.succeeded.\n' "$hook_id"
  printf 'Its signing secret is shown once, at creation. If you have not stored it,\n'
  printf 'copy it from Stripe → Developers → Webhooks → this endpoint → Signing secret.\n'
  ask STRIPE_WEBHOOK_SECRET 'STRIPE_WEBHOOK_SECRET (whsec_…): '
else
  created="$(stripe_api POST '/webhook_endpoints' \
    "url=${WEBHOOK_URL}&${events_field}&description=sqawk%20payments")" \
    || die "Could not create the Stripe webhook endpoint."
  # The signing secret is returned only in the creation response.
  STRIPE_WEBHOOK_SECRET="$(printf '%s' "$created" | python3 -c '
import json, sys
try:
    print(json.load(sys.stdin).get("secret", ""))
except Exception:
    pass
')"
  [ -n "$STRIPE_WEBHOOK_SECRET" ] \
    || die "Stripe did not return a signing secret; check the endpoint in the dashboard."
  printf 'Created a webhook for payment_intent.succeeded only.\n'
fi

case "$STRIPE_WEBHOOK_SECRET" in
  whsec_*) : ;;
  *) die "That is not a webhook signing secret (expected whsec_…). Deliveries cannot be verified without it." ;;
esac

supabase secrets set STRIPE_WEBHOOK_SECRET="$STRIPE_WEBHOOK_SECRET"

# ── 7. Store the build-time values as GitHub Actions secrets ────────
# These are compiled into the JS bundle, so CI needs them at build time. Values
# go in over stdin, not as arguments, so they never show up in `ps`.
say "Setting GitHub Actions secrets…"
secret_set() { printf '%s' "$2" | gh secret set "$1" --repo "$REPO"; }
secret_set EXPO_PUBLIC_SUPABASE_URL           "$SUPABASE_URL"
secret_set EXPO_PUBLIC_SUPABASE_ANON_KEY      "$SUPABASE_ANON_KEY"
secret_set EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY "$STRIPE_PUBLISHABLE_KEY"

# ── 8. Trigger fresh builds ────────────────────────────────────────
# A new build is needed because the publishable key is baked in at bundle time.
# This dispatches the workflows directly: they only run on pushes that touch
# mobile/**, so an empty commit would be filtered out and do nothing.
# Android owns the release tag; iOS attaches its IPA to the same release.
say "Triggering fresh builds…"
gh workflow run "$ANDROID_WORKFLOW" --repo "$REPO" --ref "$BRANCH"
gh workflow run "$IOS_WORKFLOW"     --repo "$REPO" --ref "$BRANCH"

# Nothing below needs the secrets.
STRIPE_SECRET_KEY=''; STRIPE_PUBLISHABLE_KEY=''; STRIPE_WEBHOOK_SECRET=''; DAILY_API_KEY=''

say "Done."
cat <<EOF
What happens next:
  * Both builds run at:
      https://github.com/${REPO}/actions
    Android takes ~10 minutes and publishes the APK; iOS takes ~20 and attaches
    the unsigned .ipa to the same release.
  * Once they finish, install that build. Premium and the business listing charge
    real cards through Stripe.

Verify at any time (no secret values are shown):
  supabase secrets list
  supabase functions list
  gh secret list --repo ${REPO}

Check one payment end to end:
  1. In the app: Settings -> Get sqawk Premium, pay with a real card.
  2. Stripe -> Payments shows a succeeded PaymentIntent.
  3. Settings -> Purchases shows the receipt and the badge appears on the profile.
  4. Stripe -> Developers -> Webhooks shows 200 responses for delivery.

To test safely first, use TEST keys (sk_test_/pk_test_) and card
4242 4242 4242 4242, then re-run this script with your live keys.
EOF
