# UI audit

A loop of design reviews and fixes of Hovi Space on every platform (Windows rail UI, the menus Hovi Space
adds to Gem Space's page, Android), in dark and light themes. Each cycle: a reviewer looks at fresh
screenshots as a UI/UX designer and lists defects; a fixer fixes them; the build and tests run again.
The log of cycles is [LOG.md](LOG.md).

Screenshots:

- Windows: `node docs/ui-audit/desktop-shots.js <out dir> [filter]` (Playwright; demo data from
  docs/demo/demo-state.js), dark and light, 1440×900 and 1024×640.
- Android: the real app on an emulator, in demo mode (debug builds only, `Demo.kt`):
  `.github/workflows/ui-shots.yml` runs `.github/ui/android-shots.sh` on pull requests and pushes the
  PNGs to the branch `ui-shots-android` (`git fetch origin ui-shots-android`).
  By hand: `adb shell am start -n app.gemspace.allinone/.MainActivity --es demo 1 --es screen settings`
  (screens: main list feed settings add edit menu remove templates template pick broadcast bcwarn
  actions labels label status editstatus remind note; `--es demo empty` for the welcome screen).
