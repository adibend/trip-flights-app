#!/usr/bin/env bash
# Deploys the app's Cloudflare server (wrangler.toml): AI proxy, download page/APK and /admin.
# Usage: deploy-worker.sh [folder with trip-flights.apk, version.json, index.html]
# Without a folder the files already published are kept. Needs CLOUDFLARE_API_TOKEN and
# CLOUDFLARE_ACCOUNT_ID; GROQ_API_KEY and ADMIN_IPS are (re)set as server secrets when given.
set -euo pipefail
api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers"
auth=(-H "Authorization: Bearer $CLOUDFLARE_API_TOKEN")
sub=$(curl -s "${auth[@]}" "$api/subdomain" | jq -r '.result.subdomain // empty')
if [ -z "$sub" ]; then
  # First deploy: register the account's free workers.dev address (adibend.workers.dev, or a variant if taken).
  for name in adibend adibend-trips tripflights-adibend; do
    ok=$(curl -s -X PUT "${auth[@]}" -H "content-type: application/json" "$api/subdomain" -d "{\"subdomain\":\"$name\"}" | jq -r '.success')
    [ "$ok" = true ] && { sub=$name; echo "Registered $name.workers.dev"; break; }
  done
fi
[ -n "$sub" ] || { echo "::error::No workers.dev subdomain for this Cloudflare account"; exit 1; }
url="https://trip-flights-ai.$sub.workers.dev"

rm -rf dl && mkdir -p dl
for f in trip-flights.apk version.json index.html; do
  if [ -n "${1:-}" ]; then
    [ -f "$1/$f" ] && cp "$1/$f" dl/
  else
    # keep what's published (only real files, not the fallback redirect)
    code=$(curl -s -o "dl/$f" -w '%{http_code}' "$url/$f" || true)
    [ "$code" = 200 ] || rm -f "dl/$f"
  fi
done
npm run build:admin >/dev/null
cp -r dist-admin dl/admin
# The web app (phone browsers, iPhone, computers): always the same version as the Android app.
# A release builds it (with the release's version) and keeps it as trip-flights-web.zip next to the
# APK; every other deploy re-publishes that released copy, so code on main never reaches users early.
mkdir -p dl/app
if [ -n "${1:-}" ]; then
  VITE_AI_URL="$url" npx vite build --outDir dist-web >/dev/null
  out="$(cd "$1" && pwd)/trip-flights-web.zip"
  (cd dist-web && zip -qr "$out" .)
  cp -r dist-web/. dl/app/
elif curl -sfL -o /tmp/trip-flights-web.zip "https://github.com/${GITHUB_REPOSITORY:-adibend/trip-flights-app}/releases/download/latest/trip-flights-web.zip"; then
  unzip -qo /tmp/trip-flights-web.zip -d dl/app
else
  echo "::warning::No released web app yet: publishing this build until the next release"
  VITE_AI_URL="$url" npx vite build --outDir dist-web >/dev/null
  cp -r dist-web/. dl/app/
fi

npx --yes wrangler@4 deploy | tee deploy.log
curl -s -X POST "${auth[@]}" -H "content-type: application/json" "$api/scripts/trip-flights-ai/subdomain" -d '{"enabled":true}' >/dev/null || true
# Another pipeline (the relay probe) may change the worker at the same moment ("modified
# concurrently"), so each secret is tried up to 4 times.
put_secret() {
  for i in 1 2 3 4; do
    printf '%s' "$2" | npx --yes wrangler@4 secret put "$1" --name trip-flights-ai && return 0
    sleep $((i * 10))
  done
  return 1
}
[ -n "${GROQ_API_KEY:-}" ] && put_secret GROQ_API_KEY "$GROQ_API_KEY"
[ -n "${RESEND_API_KEY:-}" ] && put_secret RESEND_API_KEY "$RESEND_API_KEY"
[ -n "${RESEND_API_KEY:-}" ] || echo "::warning::No RESEND_API_KEY secret: no email when a new user waits for approval"
[ -n "${TRAVELPAYOUTS_TOKEN:-}" ] && put_secret TRAVELPAYOUTS_TOKEN "$TRAVELPAYOUTS_TOKEN"
[ -n "${TRAVELPAYOUTS_TOKEN:-}" ] || echo "::warning::No TRAVELPAYOUTS_TOKEN secret: searches run without Aviasales"
[ -n "${ADMIN_IPS:-}" ] && put_secret ADMIN_IPS "$ADMIN_IPS"
[ -n "${ADMIN_IPS:-}" ] || echo "::warning::No ADMIN_IPS secret: the web admin page refuses every visitor until it's set"

sleep 5
curl -sf "$url/health" | tee health.json; echo
grep -q '"key":true' health.json || { echo "::error::The AI server has no Groq key"; exit 1; }
code=$(curl -s -o /dev/null -w '%{http_code}' "$url/app/")
[ "$code" = 200 ] || { echo "::error::The web app at /app/ answered $code"; exit 1; }
curl -s "$url/health" | grep -q '"relay":true' || { echo "::error::The server has no search relay"; exit 1; }
code=$(curl -s -o /dev/null -w '%{http_code}' "$url/admin/")
[ "$code" = 403 ] || { echo "::error::/admin answered $code to the CI machine (expected 403: not the home network)"; exit 1; }

# Two short, clear addresses in front of this server: the web app and the Android download.
for cfg in wrangler.app.toml wrangler.android.toml; do
  name=$(sed -n 's/^name = "\(.*\)"/\1/p' "$cfg")
  npx --yes wrangler@4 deploy -c "$cfg" >/dev/null
  curl -s -X POST "${auth[@]}" -H "content-type: application/json" "$api/scripts/$name/subdomain" -d '{"enabled":true}' >/dev/null || true
done
app_url="https://trip-flights.$sub.workers.dev"
android_url="https://trip-flights-android.$sub.workers.dev"
sleep 5
for i in 1 2 3 4 5 6; do curl -sf "$app_url/" | grep -q "<title>Trip Flights" && break; sleep 10; done
curl -sf "$app_url/" | grep -q "<title>Trip Flights" || { echo "::error::The web app address $app_url does not answer"; exit 1; }
for i in 1 2 3 4 5 6; do curl -sf "$android_url/version.json" | grep -q '"build"' && break; sleep 10; done
curl -sf "$android_url/version.json" | grep -q '"build"' || echo "::warning::The download address $android_url has no version.json yet (published with the next release)"

echo "url=$url" >> "${GITHUB_OUTPUT:-/dev/null}"
{
  echo "### Server: $url (admin page home-IP only)"
  echo "- Web app: $app_url"
  echo "- Android download: $android_url"
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
