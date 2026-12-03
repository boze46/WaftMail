#!/usr/bin/env bash
set -euo pipefail

repo=peng2132/WaftMail
release_run=47078526661
if [[ $RUNNER_OS == Windows ]]; then
    qa_dir="$(cygpath -u "$RUNNER_TEMP")/waft-upgrade"
    suffix=x64-setup.exe
    artifact=release-windows-x64
else
    qa_dir="$RUNNER_TEMP/waft-upgrade"
    suffix=amd64.deb
    artifact=release-linux-x64
fi
mkdir -p "$qa_dir"
for version in 0.2.8 0.2.9; do
    asset="Waft_${version}_${suffix}"
    url="https://github.com/$repo/releases/download/v$version/$asset"
    if [[ $version == 0.2.8 ]]; then
        curl -fsSL --retry 3 --max-time 90 "$url" -o "$qa_dir/$asset"
        continue
    fi
    for attempt in {1..24}; do
        if curl -fsSL --max-time 90 "$url" -o "$qa_dir/$asset"; then
            echo "Downloaded the v$version public release installer."
            break
        fi
        if gh run download "$release_run" --repo "$repo" --name "$artifact" --dir "$qa_dir/release-bundle"; then
            path="$(find "$qa_dir/release-bundle" -type f -name "$asset" -print -quit)"
            test -s "$path"
            cp "$path" "$qa_dir/$asset"
            echo "Downloaded the official installer from Desktop release run $release_run."
            break
        fi
        sleep 15
    done
    test -s "$qa_dir/$asset"
done
