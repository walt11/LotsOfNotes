#!/bin/sh
# Runs every check that needs only macOS, Xcode's command line tools and Node.
# Checks that load Joplin Desktop run when it is installed and are skipped otherwise.
set -eu
cd "$(dirname "$0")/.."
NODE=${NODE:-node}
export NODE
failed=""
python3 scripts/privacy_page.py --check
check() {
    echo "== $*"
    "$@" || failed="$failed
  $*"
}
for file in tests/*.cjs; do
    case $file in
    tests/joplin-backend.cjs|tests/tutorial.cjs)
        if [ ! -d /Applications/Joplin.app ]; then echo "== $file skipped, Joplin is not installed"; continue; fi ;;
    esac
    check "$NODE" --disable-warning=ExperimentalWarning "$file"
done
check "$NODE" --test android/tests/model.cjs android/tests/backup-cipher.cjs android/tests/capture.cjs android/tests/navigation.cjs android/tests/search.cjs
check osascript -l JavaScript tests/settings-browser.js
check osascript -l JavaScript tests/desktop-browser.js
check sh tests/ios-cover-image.sh
for file in ios/Tests/run-*.sh; do check sh "$file"; done
check osascript -l JavaScript ios/Tests/EditorWebKitChecks.js
if [ -n "$failed" ]; then echo "FAILED:$failed"; exit 1; fi
echo "All checks passed."
