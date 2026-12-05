#!/usr/bin/env bash
set -euo pipefail

test "${GITHUB_ACTIONS:-}" = true
qa=$(mktemp -d "$RUNNER_TEMP/waft-upgrade-deb.XXXXXX")
export XDG_CONFIG_HOME="$qa/config" XDG_DATA_HOME="$qa/data" XDG_CACHE_HOME="$qa/cache"
export GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1
db="$XDG_DATA_HOME/app.waftmail.desktop/waftmail.sqlite"
curl -fsSL --retry 3 https://github.com/peng2132/WaftMail/releases/download/v0.3.6/Waft_0.3.6_amd64.deb -o "$qa/old.deb"

exercise() {
  local package binary
  package=$(dpkg-deb -f "$1" Package)
  sudo apt-get install -y "$(realpath "$1")"
  test "$(dpkg-query -W -f='${Version}' "$package")" = "$2"
  binary=$(dpkg -L "$package" | awk '/^\/usr\/bin\/[^/]+$/ {print; exit}')
  test -x "$binary"
  xvfb-run -a dbus-run-session -- bash -s -- "$binary" "$qa" "$db" "$3" "$4" <<'BASH'
set -euo pipefail
"$1" >"$2/$4.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
for attempt in $(seq 1 60); do
  kill -0 "$pid"
  if [[ -s "$3" ]] &&
    python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); sys.exit(c.execute("pragma user_version").fetchone()[0] != int(sys.argv[2]) or c.execute("select count(*) from messages").fetchone()[0] < 6)' "$3" "$5" 2>/dev/null &&
    xdotool search --onlyvisible --name '^Waft$' >/dev/null 2>&1; then
    python3 .github/scripts/qa-v037-storage.py "$4" "$3" "$2/before.sha256"
    exit 0
  fi
  sleep 1
done
cat "$2/$4.log"
exit 1
BASH
}

exercise "$qa/old.deb" 0.3.6 before 12
exercise "$1" 0.3.7 after 13
sudo apt-get remove -y "$(dpkg-deb -f "$1" Package)"
echo 'Upgraded the installed v0.3.6 DEB to the Waft 0.3.7 DEB with the same application data.'
