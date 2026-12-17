#!/bin/bash
set -eu
[[ "${ANDROID_SERIAL:-}" =~ ^emulator-[0-9]+$ ]]
adb emu avd name | grep '^LotsNotesAPI35'
test "$(adb shell getprop ro.kernel.qemu)" = 1
jar="$ANDROID_HOME/platforms/android-35/android.jar"
tmp=$(mktemp -d)
device=$(adb shell mktemp -d /data/local/tmp/frame.XXXXXX | tr -d '\r')
[[ "$device" =~ ^/data/local/tmp/frame\.[a-zA-Z0-9]+$ ]]
trap 'rm -rf "$tmp"; adb shell rm -rf "$device"' EXIT
javac --release 11 -classpath "$jar" -d "$tmp" android/tests/PhotoExportCheck.java
"$ANDROID_HOME/build-tools/35.0.0/d8" --min-api 29 --lib "$jar" --output "$tmp/check.jar" "$tmp/net/lotsofnotes/android/PhotoExportCheck.class"
adb push "$tmp/check.jar" "$device/check.jar"
adb shell chmod 444 "$device/check.jar"
apk=$(adb shell pm path net.lotsofnotes.android | head -1 | cut -d: -f2 | tr -d '\r')
adb shell "CLASSPATH=$device/check.jar:$apk app_process / net.lotsofnotes.android.PhotoExportCheck"
