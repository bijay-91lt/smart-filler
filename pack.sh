#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
version=$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' manifest.json)
archive="smart-filler-${version}.zip"
rm -f "$archive"
zip -qrX "$archive" manifest.json options.html options.css ./*.js icons vendor
echo "$archive"
