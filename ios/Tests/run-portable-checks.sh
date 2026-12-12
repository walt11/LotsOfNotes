#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lots-portable.XXXXXX")
trap 'rm -rf "$work"' EXIT
cp ios/LotsOfNotes/Editor/Vendor/marked.min.js app/portable-format.js "$work/"
xcrun swiftc -module-cache-path "$work/modules" -parse-as-library \
    ios/LotsOfNotes/Sync/JoplinItem.swift ios/LotsOfNotes/Model/*.swift \
    ios/LotsOfNotes/Integrations/PortableNotes.swift ios/LotsOfNotes/Integrations/CollectionArchive.swift \
    ios/Tests/PortableChecks.swift -o "$work/portable"
"$work/portable" "$@"
