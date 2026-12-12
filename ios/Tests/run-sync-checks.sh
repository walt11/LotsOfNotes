#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
swiftc -swift-version 5 -D JOPLIN_PROTOCOL_CHECKS -module-cache-path "$tmp/cache" \
    ios/LotsOfNotes/Sync/*.swift ios/LotsOfNotes/Encryption/JoplinE2EE.swift \
    ios/LotsOfNotes/Model/*.swift ios/Tests/JoplinProtocolChecks.swift -o "$tmp/checks"
cp ios/LotsOfNotes/Editor/Vendor/marked.min.js "$tmp/marked.min.js"
"$tmp/checks" ios/Tests/Fixtures/joplin-native-e2ee.json
