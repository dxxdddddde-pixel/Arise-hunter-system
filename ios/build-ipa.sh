#!/bin/sh
# Local equivalent of .github/workflows/build-ipa.yml.
# Requires macOS + Xcode command line tools. No Apple ID needed for the build.
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

BUILD="$ROOT/build/iphone"
rm -rf "$BUILD/Payload" "$BUILD/ARISE.xcarchive"
rm -f "$BUILD/ARISE-HealthKit.ipa"
mkdir -p "$BUILD/Payload"

echo "==> Building ARISE.app"
xcodebuild \
  -project ios/ARISE/ARISE.xcodeproj \
  -scheme ARISE \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$BUILD/derived" \
  -archivePath "$BUILD/ARISE.xcarchive" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  archive

echo "==> Adding HealthKit entitlement placeholder signature"
cp -R "$BUILD/ARISE.xcarchive/Products/Applications/ARISE.app" "$BUILD/Payload/ARISE.app"
codesign --force --sign - \
  --entitlements ios/ARISE/ARISE/ARISE.entitlements \
  "$BUILD/Payload/ARISE.app"

APP="$BUILD/Payload/ARISE.app"
codesign --verify --strict "$APP"
# codesign display output varies by Xcode version. Check its entitlement
# listing for the key and ship the original plist for re-signing.
codesign -d --entitlements - "$APP" 2>&1 | grep -aF 'com.apple.developer.healthkit'
cp ios/ARISE/ARISE/ARISE.entitlements "$BUILD/ARISE.entitlements"
test -f "$APP/Web/js/apple-health.js"
test -f "$APP/AppIcon60x60@3x.png"
test -x "$APP/ARISE"

echo "==> Zipping IPA"
cd "$BUILD"
zip -qry ARISE-HealthKit.ipa Payload
unzip -tq ARISE-HealthKit.ipa
ls -lh ARISE-HealthKit.ipa
echo "Done: $BUILD/ARISE-HealthKit.ipa"
