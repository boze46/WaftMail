#!/bin/bash
set -euo pipefail
qa_dir="$RUNNER_TEMP/waft-official-0210-to-0211"
mkdir -p "$qa_dir/mount"
db="$HOME/Library/Application Support/app.waftmail.desktop/waftmail.sqlite"
app="$qa_dir/Waft.app"
test ! -e "$db"
for version in 0.2.10 0.2.11; do
    dmg="$qa_dir/Waft-$version.dmg"
    curl -fsSL --retry 3 "https://github.com/peng2132/WaftMail/releases/download/v$version/Waft_${version}_aarch64.dmg" -o "$dmg"
    codesign --verify --strict "$dmg"
    hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$qa_dir/mount" "$dmg"
    ditto "$qa_dir/mount/Waft.app" "$app"
    hdiutil detach "$qa_dir/mount"
    codesign --verify --deep --strict "$app"
    test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$version"
    "$app/Contents/MacOS/Waft" > "$qa_dir/run-$version.log" 2>&1 &
    app_pid=$!
    for ((n=0; n<60; n++)); do
        kill -0 "$app_pid"
        if test -f "$db" && /usr/bin/sqlite3 "$db" 'select count(*) from messages' 2>/dev/null | awk '{if($1 > 5)ok=1} END{exit !ok}'; then break; fi
        sleep 1
    done
    sleep 3
    kill -0 "$app_pid"
    if [[ $version == 0.2.10 ]]; then mode=before; else mode=after; fi
    python3 .github/scripts/qa-storage.py "$mode" "$db"
    kill "$app_pid"
    wait "$app_pid" || true
done
echo 'Public macOS 0.2.10 and 0.2.11 both launched, with the signed new app installed over the old copy and the prior synthetic mailbox, draft and body cache preserved.'
