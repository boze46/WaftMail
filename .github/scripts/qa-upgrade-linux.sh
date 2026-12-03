#!/usr/bin/env bash
set -euo pipefail
qa_dir="$RUNNER_TEMP/waft-public-deb-upgrade"
mkdir -p "$qa_dir"
export XDG_CONFIG_HOME="$qa_dir/config" XDG_DATA_HOME="$qa_dir/data" XDG_CACHE_HOME="$qa_dir/cache"
db="$XDG_DATA_HOME/app.waftmail.desktop/waftmail.sqlite"
test ! -e "$db"
sudo apt-get update -q
sudo apt-get install -y xvfb xauth
for version in 0.2.11 0.2.12; do
    deb="$qa_dir/Waft_${version}_amd64.deb"
    curl -fsSL --retry 3 "https://github.com/peng2132/WaftMail/releases/download/v$version/Waft_${version}_amd64.deb" -o "$deb"
    package=$(dpkg-deb -f "$deb" Package)
    sudo apt-get install -y "$deb"
    test "$(dpkg-query -W -f='${Version}' "$package")" = "$version"
    binary=$(dpkg -L "$package" | awk '/^\/usr\/bin\/[^/]+$/ {print; exit}')
    test -x "$binary"
    if [[ "$version" == 0.2.11 ]]; then mode=before; else mode=after; fi
    GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1 dbus-run-session -- xvfb-run -a bash -euo pipefail -c '
        "$1" >"$4" 2>&1 &
        pid=$!
        trap "kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true" EXIT
        for ((n=0; n<60; n++)); do
            if ! kill -0 "$pid"; then cat "$4"; exit 1; fi
            if [[ -s "$2" ]] && python3 -c "import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);raise SystemExit(c.execute(\"select count(*) from messages\").fetchone()[0] < 6)" "$2" 2>/dev/null; then break; fi
            sleep 1
        done
        python3 .github/scripts/qa-storage.py "$3" "$2"
    ' waft-upgrade "$binary" "$db" "$mode" "$qa_dir/$version.log"
done
echo 'Both public DEBs launched and the same synthetic mailbox, draft and cached bodies survived.'
