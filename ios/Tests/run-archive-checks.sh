#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lots-archive.XXXXXX")
trap 'rm -rf "$work"' EXIT
xcrun swiftc -module-cache-path "$work/modules" -parse-as-library \
    ios/LotsOfNotes/Integrations/CollectionArchive.swift ios/Tests/CollectionArchiveChecks.swift -o "$work/archive"
"$work/archive"
osascript -l JavaScript ios/Tests/CollectionRenderChecks.js
