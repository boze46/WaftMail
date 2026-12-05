#!/usr/bin/env bash
set -euo pipefail

[[ "${GITHUB_ACTIONS:-}" == true && ! -f "$HOME/Library/Application Support/app.waftmail.desktop/waftmail.sqlite" ]]
report="$WAFT_NOTIFICATION_QA_DIR"
mkdir -p "$report/screen"
install=$(mktemp -d "$RUNNER_TEMP/waft-notification-install.XXXXXX")
mkdir -p "$HOME/Applications"
app="$HOME/Applications/Waft.app"
test ! -e "$app"
ditto "$1" "$app"
codesign --force --deep --sign - "$app"
xcrun swiftc .github/scripts/qa-v037-allow-notifications.swift -o "$install/allow-notifications"
open -n -a "$app" --stdout "$report/app.log" --stderr "$report/app-error.log" \
  --env "WAFT_NOTIFICATION_QA_DIR=$report" --env "RUNNER_TEMP=$RUNNER_TEMP" \
  --env GITHUB_ACTIONS=true --env "RUST_LOG=$RUST_LOG"
pid=
for attempt in $(seq 1 50); do
  pid=$(pgrep -xn Waft || true)
  if [[ -n "$pid" ]]; then break; fi
  sleep .2
done
test -n "$pid"
trap 'kill "$pid" 2>/dev/null || true' EXIT

for frame in $(seq -w 0 90); do
  kill -0 "$pid"
  if grep -qs '^macos_test_authorization_request=true' "$report/inbox-notification.log" &&
     ! grep -qs '^macos_test_settings_clicked' "$report/inbox-notification.log" &&
     [[ ! -f "$report/opened-settings.log" ]]; then
    open 'x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=app.waftmail.desktop'
    touch "$report/opened-settings.log"
  fi
  if grep -qs '^fixture_completed=true\|^error=' "$report/inbox-notification.log"; then break; fi
  if ! /usr/sbin/screencapture -x "$report/screen/$frame.png"; then
    sleep 0.5
    continue
  fi
  printf '%s\t%s\n' "$frame" "$(date -u +%s)" >>"$report/frames.tsv"
  if grep -qs '^macos_test_authorization_request=true' "$report/inbox-notification.log" &&
     ! grep -qs '^macos_test_settings_clicked' "$report/inbox-notification.log" &&
     [[ ! -f "$report/test-authorization-click.log" ]]; then
    if "$install/allow-notifications" "$report/screen/$frame.png"; then
      printf '%s\n' "Enabled permission for the synthetic Waft test on frame $frame." >"$report/test-authorization-click.log"
    fi
  fi
  if grep -qs '^macos_test_settings_clicked=true' "$report/inbox-notification.log" &&
     [[ -f "$report/opened-settings.log" && ! -f "$report/returned-to-waft.log" ]]; then
    open -a "$app"
    touch "$report/returned-to-waft.log"
  fi
  sleep 0.4
done
for attempt in $(seq 1 20); do
  if grep -qs '^fixture_completed=true' "$report/inbox-notification.log"; then break; fi
  kill -0 "$pid"
  sleep 1
done
cat "$report/inbox-notification.log"
grep -q '^macos_test_settings_clicked=true' "$report/inbox-notification.log"
grep -q '^initial_sync_announced=false' "$report/inbox-notification.log"
grep -q '^window_minimized=true' "$report/inbox-notification.log"
grep -q '^incremental_mail_committed=true' "$report/inbox-notification.log"
grep -q '^incremental_mail_announced=true' "$report/inbox-notification.log"
grep -q '^fixture_completed=true' "$report/inbox-notification.log"
grep -q '^macos_history=received sound_configured=true' "$report/inbox-notification.log"
