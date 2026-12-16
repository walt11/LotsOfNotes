#!/bin/sh
# Produce browser installation artifacts outside source control. Use a fresh folder.
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
destination=$(mktemp -d "$PWD/dist/web-extensions-XXXXXX")
node extensions/build.cjs "$destination"
for browser in chrome firefox; do
    (cd "$destination/$browser" && zip -q "$destination/$browser.zip" manifest.json clip.js Logo.png)
    unzip -tq "$destination/$browser.zip"
done
xcrun safari-web-extension-converter --macos-only --swift --no-open --no-prompt \
  --copy-resources --app-name LotsOfNotesClipper --bundle-identifier net.lotsofnotes.LotsOfNotesClipper \
  --project-location "$destination" "$destination/safari"
printf 'Browser artifacts in %s\n' "$destination"
