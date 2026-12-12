#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lots-drafts.XXXXXX")
trap 'rm -rf "$work"' EXIT
cp ios/LotsOfNotes/Editor/Vendor/marked.min.js "$work/marked.min.js"
xcrun swiftc -module-cache-path "$work/modules" -parse-as-library \
    ios/LotsOfNotes/Sync/JoplinItem.swift ios/LotsOfNotes/Model/*.swift \
    ios/LotsOfNotes/Editor/MarkdownDraft.swift ios/Tests/MarkdownDraftChecks.swift -o "$work/drafts"
"$work/drafts"
