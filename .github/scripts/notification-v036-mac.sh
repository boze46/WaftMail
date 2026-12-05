#!/usr/bin/env bash
set -euo pipefail

[[ "${GITHUB_ACTIONS:-}" == true && ! -f "$HOME/Library/Application Support/app.waftmail.desktop/waftmail.sqlite" ]]
report="$WAFT_NOTIFICATION_QA_DIR"
mkdir -p "$report/screen"
install=$(mktemp -d "$RUNNER_TEMP/waft-notification-install.XXXXXX")
ditto "$1" "$install/Waft.app"
xcrun swiftc .github/scripts/qa-v037-allow-notifications.swift -o "$install/allow-notifications"
"$install/Waft.app/Contents/MacOS/Waft" >"$report/app.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT

for attempt in $(seq 1 150); do
  if grep -qs '^window_minimized=true' "$report/inbox-notification.log"; then break; fi
  kill -0 "$pid"
  sleep 0.2
done
for frame in $(seq -w 0 62); do
  kill -0 "$pid"
  /usr/sbin/screencapture -x "$report/screen/$frame.png" || break
  printf '%s\t%s\n' "$frame" "$(date -u +%s)" >>"$report/frames.tsv"
  if grep -qs '^macos_settings control=true authorization=0 ' "$report/inbox-notification.log" &&
     ! grep -qs '^modern_request_authorization' "$report/inbox-notification.log" &&
     [[ ! -f "$report/test-authorization-click.log" ]]; then
    if "$install/allow-notifications" "$report/screen/$frame.png"; then
      printf '%s\n' "Accepted the synthetic Waft permission prompt on frame $frame." >"$report/test-authorization-click.log"
    fi
  fi
  sleep 0.4
done
for attempt in $(seq 1 20); do
  if grep -qs '^fixture_completed=true' "$report/inbox-notification.log"; then break; fi
  kill -0 "$pid"
  sleep 1
done
cat "$report/inbox-notification.log"
grep -q '^initial_sync_announced=false' "$report/inbox-notification.log"
grep -q '^window_minimized=true' "$report/inbox-notification.log"
grep -q '^incremental_mail_committed=true' "$report/inbox-notification.log"
grep -q '^incremental_mail_announced=true' "$report/inbox-notification.log"
grep -q '^fixture_completed=true' "$report/inbox-notification.log"
grep -q '^macos_history=received sound_configured=true' "$report/inbox-notification.log"
