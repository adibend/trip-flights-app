#!/usr/bin/env bash
# Installs the APK on the emulator, opens it, and checks that the app really runs:
# process alive, the web UI rendered (read through Android's accessibility tree),
# no JavaScript errors or crashes in logcat, and the Hebrew switch works.
set -u
APK="$1"
PKG=com.adibend.tripflights
OUT=emulator-out
mkdir -p "$OUT"
fail() {
  echo "SMOKE TEST FAILED: $*"
  adb logcat -d > "$OUT/logcat.txt"
  adb exec-out screencap -p > "$OUT/screen-fail.png" || true
  # Make the evidence downloadable from the "ci-debug" release (CI artifacts aren't reachable everywhere).
  if [ -n "${GH_TOKEN:-}" ]; then
    gh release view ci-debug -R "$GITHUB_REPOSITORY" >/dev/null 2>&1 || gh release create ci-debug -R "$GITHUB_REPOSITORY" --prerelease --title "CI debug output" --notes "Last failed emulator test" >/dev/null
    gh release upload ci-debug "$OUT"/*.png "$OUT"/*.xml "$OUT/logcat.txt" --clobber -R "$GITHUB_REPOSITORY" || true
  fi
  exit 1
}

dump() { # $1 = file name
  local msg
  msg=$(adb shell uiautomator dump /sdcard/ui.xml 2>&1)
  case "$msg" in *dumped*) ;; *) echo "uiautomator: $msg" ;; esac
  adb pull /sdcard/ui.xml "$OUT/$1" >/dev/null
}
wait_for_text() { # $1 = text, $2 = dump name
  for i in $(seq 1 20); do
    dump "$2"
    grep -q "$1" "$OUT/$2" 2>/dev/null && return 0
    sleep 3
  done
  return 1
}
tap_visible() { # scrolls until a node with text $1 is on screen, then taps it
  for i in $(seq 1 40); do
    dump ui-find.xml
    pos=$(python3 - "$OUT/ui-find.xml" "$1" <<'PY'
import re, sys, xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1]).getroot()
h = max(int(re.findall(r"\d+", n.get("bounds"))[3]) for n in root.iter("node"))
for n in root.iter("node"):
    # exact text, or a container whose text starts with it (e.g. a <summary> with extra text)
    if (n.get("text") or "").strip() == sys.argv[2] or (n.get("text") or "").strip().startswith(sys.argv[2] + " "):
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
        if y1 > 40 and y2 < h - max(20, h // 7) and y2 > y1:  # keep clear of the bottom tab bar
            print((x1 + x2) // 2, (y1 + y2) // 2)
        break
PY
)
    if [ -n "$pos" ]; then adb shell input tap $pos; return 0; fi
    # Slow, short swipes so the page doesn't fling past the target (off-screen WebView nodes
    # report empty bounds); after 20 tries go back up in case it was skipped anyway.
    if [ "$i" -le 20 ]; then adb shell input swipe 160 ${2:-500} 160 ${3:-$(( ${2:-500} - 220 ))} 1200
    else adb shell input swipe 160 250 160 470 1200; fi
    sleep 1
  done
  return 1
}
tap_text() { # taps the centre of the first node whose text is exactly $1
  python3 - "$OUT/$2" "$1" <<'PY' | { read -r x y && adb shell input tap "$x" "$y"; }
import re, sys, xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1]).getroot()
for n in root.iter("node"):
    if n.get("text") == sys.argv[2] or n.get("content-desc") == sys.argv[2]:
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
PY
}

adb logcat -c
adb install -r "$APK" || fail "install"
adb shell am start -W -n "$PKG/.MainActivity" || fail "launch"

wait_for_text "Cheapest round trip" ui-en.xml || fail "English UI did not render"
adb exec-out screencap -p > "$OUT/screen-en.png"
adb shell pidof "$PKG" >/dev/null || fail "app process died"
grep -q "Trip setup" "$OUT/ui-en.xml" || fail "trip setup missing"

# Switch to Hebrew with the language button and check the UI follows.
tap_text "עב" ui-en.xml
wait_for_text "הלוך-חזור הזול ביותר" ui-he.xml || fail "Hebrew UI did not render"
adb exec-out screencap -p > "$OUT/screen-he.png"

# Relaunch: the language choice must persist.
adb shell am force-stop "$PKG"
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
wait_for_text "הלוך-חזור הזול ביותר" ui-he-relaunch.xml || fail "language choice not kept after restart"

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
# The "Trip" tab in the bottom bar opens the trip setup from anywhere on the page.
dump ui-tabs.xml
tap_text "Trip" ui-tabs.xml || fail "Trip tab not found"
sleep 2
sleep 1
tap_visible "Sample trip" || fail "Sample trip button not reachable"
wait_for_text "Reference trip" ui-sample.xml || fail "sample trip not loaded"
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
# The tracking card is the last one on the page: fling to the bottom, then scroll up slowly.
for i in $(seq 1 30); do adb shell input swipe 160 600 160 100 100; done
sleep 2
tap_visible "Run a background check now" 250 470 || fail "background check button not reachable"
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
