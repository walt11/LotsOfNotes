#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lots-batch.XXXXXX")
trap 'rm -rf "$work"' EXIT
cp ios/LotsOfNotes/Editor/Vendor/marked.min.js "$work/marked.min.js"
xcrun swiftc -module-cache-path "$work/modules" -parse-as-library \
    ios/LotsOfNotes/Sync/JoplinItem.swift ios/LotsOfNotes/Model/*.swift \
    ios/LotsOfNotes/Integrations/CaptureRoute.swift ios/LotsOfNotes/Integrations/WidgetNotes.swift ios/LotsOfNotes/UI/LibraryCatalog.swift ios/Tests/LibraryBatchChecks.swift -o "$work/batch-tests"
"${NODE:-node}" tests/appearance-interop.js write "$work/appearance.json"
"$work/batch-tests" "$work/appearance.json"
"${NODE:-node}" tests/appearance-interop.js read "$work/appearance.json"
