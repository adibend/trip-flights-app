# Shared helpers for the emulator tests: read the screen through Android's accessibility tree,
# find texts and fields, tap and type.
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

open_menu() { # $1 = button text, $2 = text that shows once it opened, $3 = dump name
  # Right after a (re)start the screen can still re-render under the tap: try a few times.
  for i in $(seq 1 6); do
    dump "$3"
    grep -q "$2" "$OUT/$3" 2>/dev/null && return 0 # opened late from the last tap
    tap_text "$1" "$3"
    sleep 2
    dump "$3"
    grep -q "$2" "$OUT/$3" 2>/dev/null && return 0
    sleep 3
  done
  return 1
}

fill_after() { # taps the first text field after the node with text $1 (in dump $2) and types $3
  local pos
  pos=$(python3 - "$OUT/$2" "$1" <<'PY'
import re, sys, xml.etree.ElementTree as ET
seen = False
for n in ET.parse(sys.argv[1]).getroot().iter("node"):
    if (n.get("text") or "").strip() == sys.argv[2]:
        seen = True
    elif seen and n.get("class") == "android.widget.EditText":
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
        if y2 > y1:
            print((x1 + x2) // 2, (y1 + y2) // 2)
        break
PY
)
  [ -n "$pos" ] || return 1
  adb shell input tap $pos
  sleep 1
  adb shell input keyevent KEYCODE_MOVE_END
  for _ in 1 2 3 4 5 6; do adb shell input keyevent KEYCODE_DEL; done
  adb shell input text "$3"
}
tap_after() { # scrolls until a node with text $2 is on screen BELOW the node containing $1 (e.g. a person's card), then taps it
  for i in $(seq 1 30); do
    dump ui-after.xml
    pos=$(python3 - "$OUT/ui-after.xml" "$1" "$2" <<'PY'
import re, sys, xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1]).getroot()
nodes = list(root.iter("node"))
h = max(int(re.findall(r"\d+", n.get("bounds"))[3]) for n in nodes)
anchor = None
for n in nodes:
    if sys.argv[2] in (n.get("text") or ""):
        anchor = int(re.findall(r"\d+", n.get("bounds"))[1])
        break
if anchor is not None:
    for n in nodes:
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
        if (n.get("text") or "").strip() == sys.argv[3] and y1 > anchor:
            if y2 < h - max(20, h // 7) and y2 > y1:
                print((x1 + x2) // 2, (y1 + y2) // 2)
            else:
                print("scroll")
            break
    else:
        print("scroll")
else:
    print("scroll")
PY
)
    if [ -n "$pos" ] && [ "$pos" != scroll ]; then adb shell input tap $pos; return 0; fi
    adb shell input swipe 540 1500 540 900 300
    sleep 1
  done
  return 1
}
tap_last() { # taps the last node whose text is exactly $1 (e.g. a button below a heading with the same words)
  python3 - "$OUT/$2" "$1" <<'PY' | { read -r x y && adb shell input tap "$x" "$y"; }
import re, sys, xml.etree.ElementTree as ET
hit = None
for n in ET.parse(sys.argv[1]).getroot().iter("node"):
    if (n.get("text") or "").strip() == sys.argv[2]:
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
        if y2 > y1:
            hit = ((x1 + x2) // 2, (y1 + y2) // 2)
if hit:
    print(*hit)
PY
}
fill_visible() { # scrolls until the field after label $1 is on screen, then types $2
  for i in $(seq 1 20); do
    dump ui-fill.xml
    fill_after "$1" ui-fill.xml "$2" && { adb shell input keyevent KEYCODE_BACK; return 0; }
    adb shell input swipe 160 450 160 300 1200
    sleep 1
  done
  return 1
}
