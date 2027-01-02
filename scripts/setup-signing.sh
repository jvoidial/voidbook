#!/usr/bin/env bash
# Give the Android build one stable signing key.
#
# Why this exists: the build workflow used to generate a fresh key on every run,
# so every release APK was signed by a different certificate. Android refuses to
# install a package with a different signer over an existing one, which is why
# updating meant uninstalling first. Run this once and every future release
# installs as an update.
#
# Run it on your own machine, with a JDK installed (`keytool`) and the GitHub CLI
# signed in with write access to the repository. The key is generated here, in
# `scripts/.signing/`, which is git-ignored; it leaves your machine only as
# encrypted GitHub Actions secrets. Back that directory up somewhere safe — if
# you lose the key you cannot publish an update to an existing install again.
#
#   ./scripts/setup-signing.sh                 # prompts for the repo, defaults to origin
#   REPO=owner/name ./scripts/setup-signing.sh # non-interactive
set -euo pipefail

REPO="${REPO:-$(git config --get remote.origin.url | sed -E 's#.*[:/]([^/]+/[^/]+?)(\.git)?$#\1#')}"
ALIAS="${ALIAS:-sqawk}"
DIR="$(cd "$(dirname "$0")" && pwd)/.signing"
KS="$DIR/release.keystore"

command -v keytool >/dev/null || { echo "keytool not found: install a JDK first (brew install openjdk / apt install openjdk-17-jdk)." >&2; exit 1; }
command -v gh >/dev/null || { echo "gh not found: https://cli.github.com" >&2; exit 1; }
command -v base64 >/dev/null || { echo "base64 not found." >&2; exit 1; }

mkdir -p "$DIR"
chmod 700 "$DIR"

if [ -f "$KS" ]; then
  echo "Using the existing key at $KS (delete it to generate a new one)."
  if [ -f "$DIR/password" ]; then
    PASSWORD="$(cat "$DIR/password")"
  else
    read -r -s -p "Keystore password: " PASSWORD; echo
  fi
else
  PASSWORD="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 32)"
  printf '%s' "$PASSWORD" > "$DIR/password"
  chmod 600 "$DIR/password"
  keytool -genkeypair -v -storetype PKCS12 \
    -keystore "$KS" -storepass "$PASSWORD" \
    -alias "$ALIAS" -keypass "$PASSWORD" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=SQWK, O=voidial, C=GB"
  echo
  echo "Generated $KS"
  echo "Back up $DIR — losing it means no more in-place updates for installed users."
fi

KEYSTORE_B64="$(base64 < "$KS" | tr -d '\n')"
printf '%s' "$KEYSTORE_B64" | gh secret set ANDROID_KEYSTORE_B64  --repo "$REPO"
printf '%s' "$ALIAS"         | gh secret set ANDROID_KEY_ALIAS    --repo "$REPO"
printf '%s' "$PASSWORD"      | gh secret set ANDROID_KEYSTORE_PASSWORD --repo "$REPO"
printf '%s' "$PASSWORD"      | gh secret set ANDROID_KEY_PASSWORD --repo "$REPO"

echo "Secrets set on $REPO. The next build signs with this key:"
echo "  gh workflow run android-build.yml --repo $REPO"
echo
echo "Note: apps already installed were signed by an older, throwaway key, so the"
echo "first build after this still needs one uninstall. From then on, updates"
echo "install in place."
