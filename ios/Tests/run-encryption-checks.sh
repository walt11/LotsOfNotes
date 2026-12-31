#!/bin/sh
# Encrypts with the installed Joplin and reads the result with both phone clients, then the reverse.
set -eu
cd "$(dirname "$0")/../.."
if [ ! -d /Applications/Joplin.app ]; then echo "Skipped, Joplin is not installed"; exit 0; fi
work=$(mktemp -d "${TMPDIR:-/tmp}/lots-encryption.XXXXXX")
trap 'rm -rf "$work"' EXIT
xcrun swiftc -module-cache-path "$work/modules" -parse-as-library \
    ios/LotsOfNotes/Encryption/JoplinE2EE.swift ios/Tests/E2EEChecks.swift -o "$work/swift"
for client in "$work/swift" android/tests/interop.cjs; do "${NODE:-node}" ios/Tests/E2EEInterop.cjs "$client"; done
