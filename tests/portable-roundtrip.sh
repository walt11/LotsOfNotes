#!/bin/sh
# Generate both packages with the real model tests and restore in the opposite app.
# Only the two test libraries in this temporary directory participate.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lots-roundtrip.XXXXXX")
trap 'rm -rf "$work"' EXIT
unset LOTS_PORTABLE_INPUT LOTS_PORTABLE_OUTPUT LOTS_PORTABLE_FIXTURE
LOTS_PORTABLE_FIXTURE="$work/from-mac" node --disable-warning=ExperimentalWarning tests/joplin-backend.cjs
LOTS_PORTABLE_OUTPUT="$work/from-ios" sh ios/Tests/run-portable-checks.sh "$work/from-mac"
LOTS_PORTABLE_INPUT="$work/from-ios" node --disable-warning=ExperimentalWarning tests/joplin-backend.cjs
echo "PASS: Mac to Swift and Swift ZIP to Mac, with fresh test databases."
