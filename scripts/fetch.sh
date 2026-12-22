#!/usr/bin/env bash
# fetch.sh DIR URL SHA256 [PATCHES]: DIR holds the archive's contents with PATCHES/*.patch applied,
# the archive is kept in DL (default: DIR/../../dl)
set -euo pipefail
dir=$1 url=$2 sha=$3 patches=${4:-}
dl=${DL:-$(dirname "$(dirname "$dir")")/dl}
archive=$dl/$(basename "$url")
mkdir -p "$dl"
if [ ! -f "$archive" ]; then
  curl -fsSL -o "$archive.part" "$url"
  mv "$archive.part" "$archive"
fi
echo "$sha  $archive" | sha256sum -c --quiet
rm -rf "$dir"
mkdir -p "$dir"
tar -xf "$archive" -C "$dir" --strip-components=1
if [ -n "$patches" ]; then
  for p in "$patches"/*.patch; do
    [ -e "$p" ] && patch -s -d "$dir" -p1 < "$p"
  done
fi
touch "$dir/.fetched"
