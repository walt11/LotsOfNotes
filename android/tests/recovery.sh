#!/bin/bash
# Run native tests from disposable files without installing an APK.
set -euo pipefail
[[ "${ANDROID_SERIAL:-}" =~ ^emulator-[0-9]+$ ]]
adb emu avd name | grep '^LotsNotesAPI35'
test "$(adb shell getprop ro.kernel.qemu)" = 1
jar="$ANDROID_HOME/platforms/android-35/android.jar"
tmp=$(mktemp -d)
device=$(adb shell mktemp -d /data/local/tmp/recovery.XXXXXX | tr -d '\r')
[[ "$device" =~ ^/data/local/tmp/recovery\.[a-zA-Z0-9]+$ ]]
trap 'rm -rf "$tmp"; adb shell rm -rf "$device"' EXIT
javac --release 11 -classpath "$jar" -d "$tmp" android/src/LibraryDatabase.java android/tests/{RecoveryCheck,FontCatalogCheck,JobQueueCheck,PhotoExportCheck}.java
"$ANDROID_HOME/build-tools/35.0.0/d8" --min-api 29 --lib "$jar" --classpath "$tmp" --output "$tmp/check.jar" "$tmp"/net/lotsofnotes/android/{RecoveryCheck*,FontCatalogCheck,JobQueueCheck,PhotoExportCheck}.class
adb push "$tmp/check.jar" "$device/check.jar"
adb push .build/android/LotsOfNotes.apk "$device/test.apk"
adb shell chmod 444 "$device/check.jar" "$device/test.apk"
for class in RecoveryCheck FontCatalogCheck PhotoExportCheck JobQueueCheck; do
    adb shell "CLASSPATH=$device/check.jar:$device/test.apk app_process / net.lotsofnotes.android.$class $device"
done
