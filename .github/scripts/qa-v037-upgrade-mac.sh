#!/usr/bin/env bash
set -euo pipefail

test "${GITHUB_ACTIONS:-}" = true
profile="$HOME/Library/Application Support/app.waftmail.desktop/waftmail.sqlite"
test ! -e "$profile"
qa=$(mktemp -d "$RUNNER_TEMP/waft-upgrade-mac.XXXXXX")
install="$qa/Waft.app"
mkdir "$qa/mount"
curl -fsSL --retry 3 https://github.com/peng2132/WaftMail/releases/download/v0.3.6/Waft_0.3.6_aarch64.dmg -o "$qa/old.dmg"
codesign --verify --strict "$qa/old.dmg"

exercise() (
  set -euo pipefail
  app_pid=
  mounted=false
  trap 'if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; wait "$app_pid" 2>/dev/null || true; fi
    if $mounted; then hdiutil detach "$qa/mount" >/dev/null; fi' EXIT
  hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$qa/mount" "$1"
  mounted=true
  if [[ -d "$install" ]]; then mv "$install" "$qa/Waft-v0.3.6.app"; fi
  ditto "$qa/mount/Waft.app" "$install"
  hdiutil detach "$qa/mount"
  mounted=false
  if [[ "$3" = after ]] && ! codesign --verify --deep --strict "$install"; then
    codesign --force --sign - "$install"
  fi
  codesign --verify --deep --strict "$install"
  test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$install/Contents/Info.plist")" = "$2"
  "$install/Contents/MacOS/Waft" >"$qa/launch-$2.log" 2>&1 &
  app_pid=$!
  for attempt in $(seq 1 60); do
    kill -0 "$app_pid"
    schema=$(/usr/bin/sqlite3 -readonly "$profile" 'PRAGMA user_version' 2>/dev/null || true)
    count=$(/usr/bin/sqlite3 -readonly "$profile" 'SELECT count(*) FROM messages' 2>/dev/null || true)
    if [[ "$schema" = "$4" && "$count" =~ ^[0-9]+$ ]] && (( count >= 6 )); then
      python3 .github/scripts/qa-v037-storage.py "$3" "$profile" "$qa/before.sha256"
      return 0
    fi
    sleep 1
  done
  cat "$qa/launch-$2.log"
  return 1
)

exercise "$qa/old.dmg" 0.3.6 before 12
exercise "$1" 0.3.7 after 13
echo 'Installed the Waft 0.3.7 DMG over the previously installed, signed v0.3.6 app.'
