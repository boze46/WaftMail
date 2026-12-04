#!/usr/bin/env bash
set -euo pipefail
qa_dir="$RUNNER_TEMP/waft-public-deb-upgrade"
mkdir -p "$qa_dir"
export XDG_CONFIG_HOME="$qa_dir/config" XDG_DATA_HOME="$qa_dir/data" XDG_CACHE_HOME="$qa_dir/cache"
db="$XDG_DATA_HOME/app.waftmail.desktop/waftmail.sqlite"
test ! -e "$db"
sudo apt-get update -q
sudo apt-get install -y xvfb xauth xdotool
for version in 0.2.12 0.2.13; do
    deb="$qa_dir/Waft_${version}_amd64.deb"
    curl -fsSL --retry 3 "https://github.com/peng2132/WaftMail/releases/download/v$version/Waft_${version}_amd64.deb" -o "$deb"
    package=$(dpkg-deb -f "$deb" Package)
    sudo apt-get install -y "$deb"
    test "$(dpkg-query -W -f='${Version}' "$package")" = "$version"
    binary=$(dpkg -L "$package" | awk '/^\/usr\/bin\/[^/]+$/ {print; exit}')
    test -x "$binary"
    if [[ "$version" == 0.2.12 ]]; then
        mode=before
        schema=10
    else
        mode=after
        schema=11
    fi
    GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1 xvfb-run -a dbus-run-session -- bash -euo pipefail -c '
        "$1" >"$4" 2>&1 &
        pid=$!
        trap "kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true" EXIT
        database_ready="
import sqlite3
import sys

with sqlite3.connect(sys.argv[1], timeout=1) as db:
    schema = db.execute(\"pragma user_version\").fetchone()[0]
    messages = db.execute(\"select count(*) from messages\").fetchone()[0]
raise SystemExit(schema != int(sys.argv[2]) or messages < 6)
"
        for ((n=0; n<60; n++)); do
            if ! kill -0 "$pid"; then cat "$4"; exit 1; fi
            if [[ -s "$2" ]] &&
                python3 -c "$database_ready" "$2" "$5" 2>/dev/null &&
                xdotool search --onlyvisible --name "^Waft$" >/dev/null 2>&1; then
                python3 .github/scripts/qa-storage.py "$3" "$2"
                exit 0
            fi
            sleep 1
        done
        echo "Waft did not open its window with database schema $5" >&2
        cat "$4"
        exit 1
    ' waft-upgrade "$binary" "$db" "$mode" "$qa_dir/$version.log" "$schema"
done
echo 'Both public DEBs launched and the same synthetic mailbox, draft and cached bodies survived.'
