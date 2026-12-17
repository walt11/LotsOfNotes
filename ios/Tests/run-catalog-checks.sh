#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lots-catalog.XXXXXX")
trap 'rm -rf "$work"' EXIT
xcrun swiftc -module-cache-path "$work/modules" -parse-as-library \
  ios/LotsOfNotes/Sync/JoplinItem.swift ios/LotsOfNotes/Model/*.swift \
  ios/LotsOfNotes/Integrations/CaptureRoute.swift ios/LotsOfNotes/Integrations/WidgetNotes.swift ios/LotsOfNotes/UI/LibraryCatalog.swift ios/Tests/LibraryCatalogChecks.swift \
  -o "$work/catalog-checks"
"$work/catalog-checks"
