#!/bin/bash
# A small SDK-only build. Keep the iOS and Android web resources byte-identical.
set -euo pipefail
cd "$(dirname "$0")/.."
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
if [[ -z "${JAVA_HOME:-}" && -d /opt/homebrew/opt/openjdk@17 ]]; then
    export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
fi
export PATH="${JAVA_HOME:+$JAVA_HOME/bin:}$ANDROID_HOME/build-tools/35.0.0:$PATH"
jar="$ANDROID_HOME/platforms/android-35/android.jar"
out=.build/android
mkdir -p "$out"
work=$(mktemp -d "$out/build.XXXXXX")
trap 'rm -rf "$work"' EXIT
assets="$work/assets"
mkdir -p "$work/classes" "$work/dex" "$assets" "$work/res"
cp -R android/res/ "$work/res/"
cp -R app/covers "$assets/"
cp app/{move-tree,editor,attachments,table-editor,find-replace}.{js,css} app/{saved-searches,media,conflict-compare,portable-format,markdown,popovers,inspector,formula,xps,code-syntax}.js app/vendor/* app/privacy-policy.txt "$assets/"
cp ios/LotsOfNotes/Editor/{PhoneWriter.js,PhoneWriter.css,Vendor/*} android/web/* "$assets/"
python3 - "$assets" <<'PY'
import sys,json
from pathlib import Path
out=Path(sys.argv[1])
html=Path('ios/LotsOfNotes/Editor/NoteEditor.html').read_text()
marker='<script defer src="marked.min.js">'
shell='<main id="lots-app"></main>'
assert marker in html and shell in html and 'img-src data:' in html
html=html.replace("img-src data:", "img-src 'self' data:")
html=html.replace(marker, '<link rel="stylesheet" href="mobile.css"><link rel="stylesheet" href="move-tree.css"><script defer src="bridge.js"></script>'+marker)
html=html.replace(shell,Path('android/web/shell.html').read_text())
scripts=['move-tree','saved-searches','capture','widgets','portable','encryption','conflict-compare','portable-format','config','model','background','mobile','sharing']
tags=''.join(f'<script defer src="{name}.js"></script>' for name in scripts)
(out/'index.html').write_text(html.replace('</head>', tags+'</head>'))
covers=sorted(p.stem for p in (out/'covers').glob('*.webp'))
policy=(out/'privacy-policy.txt').read_text()
(out/'config.js').write_text('window.covers='+json.dumps(covers)+';window.policy='+json.dumps(policy))

PY
rm "$assets/shell.html" "$assets/privacy-policy.txt"
aapt2 compile --dir "$work/res" -o "$work/res.zip"
suffix=""
debug=""
if [[ "${TEST_BUILD:-}" == 1 ]]; then debug=--debug-mode; suffix=-test; fi
aapt2 link $debug -I "$jar" --manifest android/AndroidManifest.xml -A "$assets" --java "$work" -o "$work/base.apk" "$work/res.zip"
javac --release 11 -encoding UTF-8 -classpath "$jar" -d "$work/classes" android/src/*.java "$work/net/lotsofnotes/android/R.java"
d8 --min-api 29 --lib "$jar" --output "$work/dex" "$work"/classes/net/lotsofnotes/android/*.class
zip -jq "$work/base.apk" "$work"/dex/*.dex
zipalign -f 4 "$work/base.apk" "$work/aligned.apk"
key="$HOME/.android/lots-development.jks"
if [[ ! -e "$key" ]];then
    mkdir -p "$HOME/.android"
    (umask 077; keytool -genkeypair -keystore "$key" -alias development -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Android Debug' -storepass android -keypass android)
fi
apk="$out/LotsOfNotes$suffix.apk"
apksigner sign --v4-signing-enabled false --ks "$key" --ks-pass pass:android --out "$work/signed.apk" "$work/aligned.apk"
apksigner verify --verbose "$work/signed.apk"
zipalign -c 4 "$work/signed.apk"
python3 android/tests/bundle.py "$work/signed.apk"
mv "$work/signed.apk" "$apk"
echo "$apk"
