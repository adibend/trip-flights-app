#!/usr/bin/env bash
# Admin dashboard on the real APK: the test build talks to the Firebase emulators running on the
# CI machine (10.0.2.2 from the Android emulator), with the real firestore.rules.
# A friend's account is seeded on the server; the admin signs up in the app, confirms the email,
# opens the dashboard, approves the friend, sets the daily AI limit and opens their trips and errors.
set -u
APK="$1"
. "$(dirname "$0")/lib.sh"
AUTH=http://127.0.0.1:9099
FS="http://127.0.0.1:8080/v1/projects/trip-flights/databases/(default)/documents"
OWNER="Authorization: Bearer owner" # Firestore emulator: bypasses the rules for seeding and checks

# --- seed a friend who is waiting for approval, with a trip and an error report
signup=$(curl -sf -X POST -H 'content-type: application/json' \
  -d '{"email":"friend@example.com","password":"secret1","returnSecureToken":true}' \
  "$AUTH/identitytoolkit.googleapis.com/v1/accounts:signUp?key=test") || fail "seed: friend sign-up"
FRIEND=$(echo "$signup" | python3 -c 'import json,sys; print(json.load(sys.stdin)["localId"])')
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -sf -X PATCH -H "$OWNER" -H 'content-type: application/json' "$FS/users/$FRIEND" -d "{\"fields\":{
  \"email\":{\"stringValue\":\"friend@example.com\"},\"name\":{\"stringValue\":\"Friend\"},\"status\":{\"stringValue\":\"pending\"},
  \"verified\":{\"booleanValue\":true},\"createdAt\":{\"stringValue\":\"$now\"},\"lastSeen\":{\"stringValue\":\"$now\"},
  \"build\":{\"integerValue\":\"30\"},\"aiDailyLimit\":{\"integerValue\":\"30\"},\"aiDay\":{\"stringValue\":\"\"},
  \"aiToday\":{\"integerValue\":\"0\"},\"aiCalls\":{\"integerValue\":\"3\"},\"aiTokens\":{\"integerValue\":\"0\"},\"tripCount\":{\"integerValue\":\"1\"}}}" >/dev/null || fail "seed: friend profile"
curl -sf -X PATCH -H "$OWNER" -H 'content-type: application/json' "$FS/users/$FRIEND/trips/t1" -d "{\"fields\":{
  \"id\":{\"stringValue\":\"t1\"},\"name\":{\"stringValue\":\"Tel Aviv to Warsaw\"},\"kind\":{\"stringValue\":\"simple\"},
  \"updatedAt\":{\"stringValue\":\"$now\"},\"lowest\":{\"integerValue\":\"275\"},\"data\":{\"stringValue\":\"{}\"}}}" >/dev/null || fail "seed: trip"
curl -sf -X PATCH -H "$OWNER" -H 'content-type: application/json' "$FS/users/$FRIEND/errors/e1" -d "{\"fields\":{
  \"time\":{\"stringValue\":\"$now\"},\"build\":{\"integerValue\":\"30\"},\"where\":{\"stringValue\":\"search\"},
  \"message\":{\"stringValue\":\"Google refused the requests (429)\"}}}" >/dev/null || fail "seed: error"
field() { # $1 = field of the friend's profile, read on the server
  curl -sf -H "$OWNER" "$FS/users/$FRIEND" | python3 -c "import json,sys; f=json.load(sys.stdin)['fields'].get('$1',{}); print(f.get('stringValue', f.get('integerValue','')))"
}

# --- the admin test build replaces the release build (different signature)
adb uninstall "$PKG" >/dev/null 2>&1
adb install "$APK" || fail "install admin test APK"
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null || fail "launch"
wait_for_text "Cheapest round trip" adm-start.xml || fail "app did not start"

# --- sign up as the admin
tap_text "Account" adm-start.xml || fail "account button not found"
wait_for_text "Create an account" adm-acct.xml || fail "account screen did not open"
tap_visible "Create an account" || fail "create-account link"
wait_for_text "Your name" adm-signup.xml || fail "sign-up form did not open"
fill_visible "Your name" "Adi" || fail "name field"
fill_visible "Email" "adibend@gmail.com" || fail "email field"
fill_visible "Password" "admin123" || fail "password field"
tap_visible "Create account" || fail "create account button"
wait_for_text "Please confirm your email" adm-verify.xml || fail "no email confirmation step"
adb exec-out screencap -p > "$OUT/screen-admin-signup.png"

# --- click the confirmation link the Auth emulator "sent", then tell the app
link=$(curl -sf "$AUTH/emulator/v1/projects/trip-flights/oobCodes" | python3 -c '
import json,sys
codes=[c for c in json.load(sys.stdin)["oobCodes"] if c["email"]=="adibend@gmail.com" and c["requestType"]=="VERIFY_EMAIL"]
print(codes[-1]["oobLink"] if codes else "")')
[ -n "$link" ] || fail "no verification email"
curl -sf "$link" >/dev/null || fail "verification link"
tap_visible "I've confirmed it" || fail "confirm button"
wait_for_text "Open the admin dashboard" adm-confirmed.xml || fail "admin not recognised after confirming the email"
tap_visible "Open the admin dashboard" || fail "dashboard button"
wait_for_text "friend@example.com" adm-dash.xml || fail "dashboard doesn't list the friend"
adb exec-out screencap -p > "$OUT/screen-admin-dashboard.png"

# --- approve the friend
tap_visible "Approve" || fail "approve button"
for i in $(seq 1 15); do [ "$(field status)" = active ] && break; sleep 2; done
[ "$(field status)" = active ] || fail "friend not approved on the server (status: $(field status))"
echo "approved: friend status is active"

# --- daily AI limit 30 -> 10
fill_visible "AI per day" "10" || fail "limit field"
tap_visible "Save limit" || fail "save limit button"
for i in $(seq 1 15); do [ "$(field aiDailyLimit)" = 10 ] && break; sleep 2; done
[ "$(field aiDailyLimit)" = 10 ] || fail "daily limit not saved (aiDailyLimit: $(field aiDailyLimit))"
echo "limit: friend's daily AI limit is 10"

# --- the friend's trips and errors
# The list redraws after each change, which can swallow a tap: try up to 3 times.
shown=""
for attempt in 1 2 3; do
  sleep 2
  tap_after "friend@example.com" "Trips and errors" || fail "friend's details button"
  for i in $(seq 1 8); do
    dump adm-details.xml
    if grep -q "Google refused the requests" "$OUT/adm-details.xml"; then shown=1; break; fi
    sleep 2
  done
  [ -n "$shown" ] && break
  echo "details not open yet (attempt $attempt)"
done
[ -n "$shown" ] || fail "friend's error report not shown"
grep -q "Tel Aviv to Warsaw" "$OUT/adm-details.xml" || fail "friend's trip not shown"
adb exec-out screencap -p > "$OUT/screen-admin-details.png"

# --- block, then check
tap_visible "Block" || fail "block button"
for i in $(seq 1 15); do [ "$(field status)" = blocked ] && break; sleep 2; done
[ "$(field status)" = blocked ] || fail "friend not blocked (status: $(field status))"
echo "blocked: friend status is blocked"

adb logcat -d | grep -E "AndroidRuntime: Process: $PKG" && fail "app crashed"
echo "ADMIN SMOKE TEST PASSED"
