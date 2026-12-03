#!/usr/bin/env bash
set -euo pipefail

qa_dir="$RUNNER_TEMP/waft-upgrade"
export XDG_CONFIG_HOME="$qa_dir/config" XDG_DATA_HOME="$qa_dir/data" XDG_CACHE_HOME="$qa_dir/cache"
export GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1
mkdir -p "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME"
db="$XDG_DATA_HOME/app.waftmail.desktop/waftmail.sqlite"
test ! -e "$db"

sudo apt-get update -q
sudo apt-get install -y xvfb xauth xdotool dbus-x11
for version in 0.2.8 0.2.9; do
    deb="$qa_dir/Waft_${version}_amd64.deb"
    sudo apt-get install -y "$deb"
    package=$(dpkg-deb -f "$deb" Package)
    test "$(dpkg-query -W -f='${Version}' "$package")" = "$version"
    executable=$(dpkg-query -L "$package" | grep -E '^/usr/bin/[^/]+$')
    dbus-run-session -- xvfb-run -a bash -s -- "$executable" "$db" "$qa_dir" "$version" <<'CHECK'
set -euo pipefail
"$1" > "$3/linux-$4.log" 2>&1 &
app=$!
trap 'kill "$app" 2>/dev/null || true; wait "$app" 2>/dev/null || true' EXIT
for ((n=0; n<55; n++)); do
    kill -0 "$app"
    if [[ -s $2 ]] && xdotool search --onlyvisible --name '^Waft$' >/dev/null 2>&1; then
        python3 .github/scripts/qa-upgrade-storage.py "$4" "$2" "$3/snapshot"
        exit 0
    fi
    sleep 1
done
cat "$3/linux-$4.log"
exit 1
CHECK
done
