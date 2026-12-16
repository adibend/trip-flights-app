#!/usr/bin/env bash
# Installs the APK on the emulator, opens it, and checks that the app really runs:
# process alive, the web UI rendered (read through Android's accessibility tree),
# no JavaScript errors or crashes in logcat, and the Hebrew switch works.
set -u
APK="$1"
PKG=com.adibend.tripflights
OUT=emulator-out
mkdir -p "$OUT"
fail() { echo "SMOKE TEST FAILED: $*"; adb logcat -d > "$OUT/logcat.txt"; exit 1; }

dump() { # $1 = file name
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/$1" >/dev/null
}
wait_for_text() { # $1 = text, $2 = dump name
  for i in $(seq 1 20); do
    dump "$2"
    grep -q "$1" "$OUT/$2" 2>/dev/null && return 0
    sleep 3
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

wait_for_text "Cheapest itinerary" ui-en.xml || fail "English UI did not render"
adb exec-out screencap -p > "$OUT/screen-en.png"
adb shell pidof "$PKG" >/dev/null || fail "app process died"
grep -q "Dates and travellers" "$OUT/ui-en.xml" || fail "settings section missing"

# Switch to Hebrew with the language button and check the UI follows.
tap_text "עב" ui-en.xml
wait_for_text "המסלול הזול ביותר" ui-he.xml || fail "Hebrew UI did not render"
adb exec-out screencap -p > "$OUT/screen-he.png"

# Relaunch: the language choice must persist.
adb shell am force-stop "$PKG"
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
wait_for_text "המסלול הזול ביותר" ui-he-relaunch.xml || fail "language choice not kept after restart"

adb logcat -d > "$OUT/logcat.txt"
if grep -E "FATAL EXCEPTION|AndroidRuntime: Process: $PKG" "$OUT/logcat.txt"; then fail "native crash"; fi
if grep -E "Capacitor/Console.*(Uncaught|TypeError|ReferenceError|SyntaxError)" "$OUT/logcat.txt"; then fail "JavaScript error"; fi
echo "SMOKE TEST PASSED"
