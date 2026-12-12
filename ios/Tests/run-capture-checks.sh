#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lots-captures.XXXXXX")
trap 'rm -rf "$work"' EXIT
xcrun swiftc -swift-version 5 -module-cache-path "$work/modules" \
    ios/LotsOfNotes/Integrations/SharedCaptureInbox.swift ios/LotsOfNotes/Integrations/CaptureRoute.swift \
    ios/LotsOfNotes/Integrations/WidgetNotes.swift ios/Tests/CaptureInboxChecks.swift -o "$work/queue"
"$work/queue"
xcrun swiftc -swift-version 5 -module-cache-path "$work/modules" -parse-as-library \
    ios/LotsOfNotes/Sync/JoplinItem.swift ios/LotsOfNotes/Model/*.swift \
    ios/LotsOfNotes/Integrations/SharedCaptureInbox.swift ios/LotsOfNotes/Integrations/StoreCaptureImport.swift \
    ios/Tests/CaptureStoreChecks.swift -o "$work/store"
"$work/store"
"${NODE:-node}" ios/Tests/SafariClipChecks.cjs
