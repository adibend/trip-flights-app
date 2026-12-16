#!/usr/bin/env bash
# One-time setup: creates your private APK signing key and stores it as GitHub secrets,
# so every CI build is signed by you and only your builds can update the installed app.
# Needs: Java (keytool), GitHub CLI logged in (gh auth login). Run on your own computer.
# If the key already exists, print its fingerprints again with:
#   keytool -list -v -keystore tripflights-release.jks -alias tripflights | grep -E "SHA1:|SHA256:"
set -euo pipefail
REPO="${1:-adibend/trip-flights-app}"
read -r -s -p "Choose a keystore password (min 6 characters): " PW; echo
keytool -genkeypair -v -keystore tripflights-release.jks -alias tripflights -keyalg RSA -keysize 2048 \
  -validity 10000 -storepass "$PW" -keypass "$PW" -dname "CN=Trip Flights, O=adibend"
base64 < tripflights-release.jks | tr -d '\n' | gh secret set ANDROID_KEYSTORE_B64 -R "$REPO"
printf '%s' "$PW" | gh secret set ANDROID_KEYSTORE_PASSWORD -R "$REPO"
printf '%s' "tripflights" | gh secret set ANDROID_KEY_ALIAS -R "$REPO"
printf '%s' "$PW" | gh secret set ANDROID_KEY_PASSWORD -R "$REPO"
echo
echo "SHA-1 and SHA-256 fingerprints (paste them into Firebase -> Project settings -> your Android app):"
keytool -list -v -keystore tripflights-release.jks -alias tripflights -storepass "$PW" | grep -E "SHA1:|SHA256:"
echo
echo "Done. Keep tripflights-release.jks and the password somewhere safe (a password manager):"
echo "without them you can't publish updates that install over the app."
