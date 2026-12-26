#!/usr/bin/env bash
# ==================================================================
#  Build signed release APK - "Student Portal" v1.4.59 (75)
#  Branch: fix/session-persistence
#  Fixes: persistent session (silent re-login) + campus calendar
#         one-semester grid + tile emoji removed.
#  Run from inside your university-portal project folder.
#  Your signing key (android/keystore.properties) stays on YOUR PC.
#  Needs: Node.js + npm, JDK 17, Android SDK (ANDROID_HOME or
#         ANDROID_SDK_ROOT set, or android/local.properties).
# ==================================================================
set -e
cd "$(dirname "$0")"

echo "[1/6] Checking project folder..."
if [ ! -f package.json ]; then
  echo "ERROR: package.json not found."
  echo "       Copy this file into your university-portal folder and run it there."
  exit 1
fi
if [ ! -f android/keystore.properties ]; then
  echo "WARNING: android/keystore.properties not found."
  echo "         The APK may build unsigned. Make sure your keystore.properties"
  echo "         is inside the android/ folder, as usual."
fi

echo "[2/6] Switching to branch fix/session-persistence..."
git fetch origin
git checkout fix/session-persistence
git pull --ff-only origin fix/session-persistence

echo "[3/6] Installing dependencies (npm install)..."
npm install

echo "[4/6] Preparing web assets (npm run app:sync)..."
npm run app:sync

echo "[5/6] Building release APK (takes a few minutes)..."
(cd android && ./gradlew assembleRelease)

echo "[6/6] Collecting the APK..."
SRC="android/app/build/outputs/apk/release/app-release.apk"
[ -f "$SRC" ] || { echo "ERROR: APK not found at $SRC"; exit 1; }
cp -f "$SRC" "app-75.apk"
echo
echo "APK ready: $(pwd)/app-75.apk"
sha256sum app-75.apk
echo
echo "Send app-75.apk in the chat and Muse will publish it to the update channel."
