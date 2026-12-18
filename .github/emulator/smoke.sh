#!/usr/bin/env bash
# Installs the APK on the emulator, opens it, and checks that the app really runs:
# process alive, the web UI rendered (read through Android's accessibility tree),
# no JavaScript errors or crashes in logcat, and the Hebrew switch works.
set -u
APK="$1"
. "$(dirname "$0")/lib.sh"

adb logcat -c
adb install -r "$APK" || fail "install"
adb shell am start -W -n "$PKG/.MainActivity" || fail "launch"

# A new user starts on the new trip's setup screen.
wait_for_text "Trip setup" ui-en.xml || fail "English UI did not render"
adb exec-out screencap -p > "$OUT/screen-en.png"
adb shell pidof "$PKG" >/dev/null || fail "app process died"
grep -q "Trip setup" "$OUT/ui-en.xml" || fail "trip setup missing"

# Switch to Hebrew with the language button and check the UI follows.
tap_text "עב" ui-en.xml
wait_for_text "הגדרות הטיול" ui-he.xml || fail "Hebrew UI did not render"
adb exec-out screencap -p > "$OUT/screen-he.png"

# Relaunch: the language choice must persist.
adb shell am force-stop "$PKG"
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
wait_for_text "הגדרות הטיול" ui-he-relaunch.xml || fail "language choice not kept after restart"

# Back to English, set up a simple trip like a new user (Tel Aviv -> Warsaw), and run a real search.
tap_text "EN" ui-he-relaunch.xml
wait_for_text "Trip setup" ui-en2.xml || fail "English UI after switching back"
find_to() { python3 - "$OUT/$1" <<'PY'
import re, sys, xml.etree.ElementTree as ET
# The destination box is the first text field after the "To" label.
seen_to = False
for n in ET.parse(sys.argv[1]).getroot().iter("node"):
    if (n.get("text") or "").strip() == "To":
        seen_to = True
    elif seen_to and n.get("class") == "android.widget.EditText":
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
        h = max(int(re.findall(r"\d+", m.get("bounds"))[3]) for m in ET.parse(sys.argv[1]).getroot().iter("node"))
        if y2 > y1 and y1 > 40 and y2 < h - max(20, h // 7):  # on screen and clear of the bottom tab bar
            print((x1 + x2) // 2, (y1 + y2) // 2)
        break
PY
}
pos=""
for i in $(seq 1 15); do
  dump ui-to.xml
  pos=$(find_to ui-to.xml)
  [ -n "$pos" ] && break
  adb shell input swipe 160 450 160 250 1200   # slow scroll down to the form
  sleep 1
done
[ -n "$pos" ] || fail "destination field not found"
adb shell input tap $pos
sleep 1
adb shell input text "Warsaw"
sleep 1
adb shell input keyevent 4     # Back: hide the keyboard and suggestions
sleep 1
tap_visible "Save" || fail "Save button not reachable"
wait_for_text "Tel Aviv → Warsaw" ui-saved.xml || { grep -o 'text="[^"]*"' "$OUT/ui-saved.xml" | head -40; fail "trip was not saved"; }
adb exec-out screencap -p > "$OUT/screen-trip.png"
if ! tap_visible "Search prices now"; then
  echo "Screen texts:"; grep -o 'text="[^"]*"' "$OUT/ui-find.xml" | head -60
  adb logcat -d | grep -E "Capacitor|chromium|AndroidRuntime" | tail -40
  fail "search button not reachable"
fi
start=$(date +%s)
found=""
while [ $(( $(date +%s) - start )) -lt 420 ]; do
  sleep 10
  dump ui-search.xml
  if grep -q "Search finished\|No flights found\|No complete itinerary" "$OUT/ui-search.xml"; then found=1; break; fi
done
elapsed=$(( $(date +%s) - start ))
python3 - "$OUT/ui-search.xml" > "$OUT/search-log.txt" <<'PY'
import sys, xml.etree.ElementTree as ET
seen = []
for n in ET.parse(sys.argv[1]).getroot().iter("node"):
    t = (n.get("text") or "").strip()
    if t and t not in seen:
        seen.append(t)
print("\n".join(seen))
PY
echo "search took ${elapsed}s" >> "$OUT/search-log.txt"
cat "$OUT/search-log.txt" | tail -40
[ -n "$found" ] || fail "search did not finish in 7 minutes"
for i in 1 2 3 4 5 6 7 8; do adb shell input swipe 160 150 160 600 200; done
sleep 1
adb exec-out screencap -p > "$OUT/screen-results.png"

# The reference trip (two groups, child of 17, meeting city, UNTOLD) from the sample file, searched for real.
for i in 1 2 3 4 5 6 7 8; do adb shell input swipe 160 150 160 600 150; done
# The "Trip" tab in the bottom bar opens the trip setup screen.
dump ui-tabs.xml
tap_text "Edit trip" ui-tabs.xml || fail "Edit trip tab not found"
sleep 2
sleep 1
tap_visible "Sample trip" || fail "Sample trip button not reachable"
wait_for_text "Reference trip" ui-sample.xml || fail "sample trip not loaded"
# Searching happens on the Flights screen.
dump ui-tabs2.xml
tap_text "Flights" ui-tabs2.xml || fail "Flights tab not found"
sleep 2
tap_visible "Search prices now" || fail "search button not reachable (group trip)"
start=$(date +%s); found=""
while [ $(( $(date +%s) - start )) -lt 600 ]; do
  sleep 15
  dump ui-gsearch.xml
  if grep -q "Search finished\\|No complete itinerary" "$OUT/ui-gsearch.xml"; then found=1; break; fi
done
gelapsed=$(( $(date +%s) - start ))
python3 - "$OUT/ui-gsearch.xml" > "$OUT/search-log-group.txt" <<'PY'
import sys, xml.etree.ElementTree as ET
seen = []
for n in ET.parse(sys.argv[1]).getroot().iter("node"):
    t = (n.get("text") or "").strip()
    if t and t not in seen:
        seen.append(t)
print("\n".join(seen))
PY
echo "group search took ${gelapsed}s" >> "$OUT/search-log-group.txt"
grep -E "Search finished|No complete|rejected|Meet in|refused" "$OUT/search-log-group.txt" | head -20
echo "group search took ${gelapsed}s"
[ -n "$found" ] || fail "group search did not finish in 10 minutes"
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do adb shell input swipe 160 150 160 600 150; done
sleep 1
adb exec-out screencap -p > "$OUT/screen-group.png"

# Background check: the runner must check the trips and post a notification, even with no change.
adb shell pm grant com.adibend.tripflights android.permission.POST_NOTIFICATIONS 2>/dev/null || true
# The tracking card is on the Alerts screen.
dump ui-tabs3.xml
tap_text "Alerts" ui-tabs3.xml || fail "Alerts tab not found"
sleep 2
tap_visible "Run a background check now" || fail "background check button not reachable"
bgfound=""
for i in $(seq 1 40); do
  sleep 10
  if adb shell dumpsys notification --noredact | grep -q -E "Price check|Price drop"; then bgfound=1; break; fi
done
adb shell dumpsys notification --noredact | grep -E "android.title|android.text" | grep -v -i "android system\|usb" | head -6 | tee "$OUT/background-notification.txt"
[ -n "$bgfound" ] || fail "background check posted no notification"
adb exec-out screencap -p > "$OUT/screen-background.png"

adb logcat -d > "$OUT/logcat.txt"
# Only this app's crashes count (other emulator apps sometimes crash on their own).
if grep -q "AndroidRuntime: Process: $PKG" "$OUT/logcat.txt"; then
  grep -B2 -A30 "AndroidRuntime: Process: $PKG" "$OUT/logcat.txt" | head -60
  fail "native crash"
fi
if grep -E "Capacitor/Console.*(Uncaught|TypeError|ReferenceError|SyntaxError)" "$OUT/logcat.txt"; then fail "JavaScript error"; fi
echo "SMOKE TEST PASSED"
