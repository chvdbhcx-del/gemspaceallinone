#!/usr/bin/env bash
# Screenshots of the real Android UI in demo mode (Demo.kt), dark and light, for the UI audit
# (docs/ui-audit). Runs inside the emulator job of .github/workflows/ui-shots.yml.
set -u
PKG=app.gemspace.allinone
OUT=${1:-shots}
mkdir -p "$OUT"
adb install -r -g android/app/build/outputs/apk/debug/app-debug.apk
adb shell settings put system font_scale 1.0
SCREENS="main list fmenu feed settings add edit menu remove templates template pick broadcast numbers bcwarn actions labels label status editstatus remind note auto autoai autochats autolog repeat repeatwait quiet groups group grouped lock lockset lockpass proxy sort sorted clear search bcrun empty many-list many-main many-broadcast nochats-list nochats-feed"
shot() { adb exec-out screencap -p > "$OUT/$1.png"; echo "saved $1"; }
for theme in dark light; do
  if [ "$theme" = dark ]; then adb shell cmd uimode night yes; else adb shell cmd uimode night no; fi
  sleep 2
  for s in $SCREENS; do
    adb shell am force-stop $PKG
    if [ "$s" = empty ]; then adb shell am start -W -n $PKG/.MainActivity --es demo empty >/dev/null
    # many-… and nochats-…: 30 accounts with long names, with and without chats
    elif [ "${s#*-}" != "$s" ]; then adb shell am start -W -n $PKG/.MainActivity --es demo "${s%%-*}" --es screen "${s#*-}" >/dev/null
    else adb shell am start -W -n $PKG/.MainActivity --es demo 1 --es screen "$s" >/dev/null; fi
    sleep 5
    shot "$theme-$s"
    case "$s" in
      settings|list|broadcast|numbers|templates|auto|autoai|repeat|sort)
        for i in 2 3; do adb shell input swipe 540 1700 540 600 300; sleep 1.5; shot "$theme-$s$i"; done ;;
    esac
  done
done
# large system font: the screens most likely to break
adb shell cmd uimode night yes
adb shell settings put system font_scale 1.3
for s in main list settings add status remove broadcast; do
  adb shell am force-stop $PKG
  adb shell am start -W -n $PKG/.MainActivity --es demo 1 --es screen "$s" >/dev/null
  sleep 5; shot "font130-$s"
done
adb shell settings put system font_scale 1.0
ls -l "$OUT" | head -120
