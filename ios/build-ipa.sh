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
CLIENT="${DRIVE_CLIENT_ID:-}"
CALLBACK=arise-drive-unconfigured
if [ -n "$CLIENT" ]; then
  echo "$CLIENT" | grep -Eq '^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$' || exit 1
  CALLBACK="com.googleusercontent.apps.${CLIENT%.apps.googleusercontent.com}"
fi
xcodebuild \
  -project ios/ARISE/ARISE.xcodeproj \
  -scheme ARISE \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$BUILD/derived" \
  -archivePath "$BUILD/ARISE.xcarchive" \
  DRIVE_CLIENT_ID="$CLIENT" DRIVE_CALLBACK="$CALLBACK" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  archive

echo "==> Adding HealthKit entitlement placeholder signature"
cp -R "$BUILD/ARISE.xcarchive/Products/Applications/ARISE.app" "$BUILD/Payload/ARISE.app"
APP="$BUILD/Payload/ARISE.app"
WATCH="$APP/Watch/ARISEWatch.app"
WIDGETS="$APP/PlugIns/ARISEWidgets.appex"
test -x "$WATCH/ARISEWatch"
test -x "$WIDGETS/ARISEWidgets"
test -s "$WIDGETS/data.js"
test "$(plutil -extract WKCompanionAppBundleIdentifier raw "$WATCH/Info.plist")" = "com.arise.hunter.system"
test "$(plutil -extract NSExtension.NSExtensionPointIdentifier raw "$WIDGETS/Info.plist")" = "com.apple.widgetkit-extension"
for target in "$WATCH" "$WIDGETS" "$APP"; do
  rights=ios/ARISE/ARISE/ARISE.entitlements
  if [ "$target" != "$WATCH" ]; then
    # The sideload signer replaces this temporary prefix with the selected team.
    identifier=$(plutil -extract CFBundleIdentifier raw "$target/Info.plist")
    rights="$BUILD/$identifier.entitlements"
    sed -e 's/$(AppIdentifierPrefix)/AAAAAAAAAA./g' -e 's/$(PRODUCT_BUNDLE_IDENTIFIER)/'"$identifier"'/g' \
      ios/ARISE/Glances/Hydration.entitlements > "$rights"
  fi
  codesign --force --sign - --entitlements "$rights" "$target"
  codesign --verify --strict "$target"
done
# codesign display output varies by Xcode version. Check its entitlement
# listing for the key and ship the original plist for re-signing.
codesign -d --entitlements - "$APP" 2>&1 | grep -aF 'com.apple.developer.healthkit'
cp "$rights" "$BUILD/ARISE.entitlements"
test -f "$APP/Web/js/apple-health.js"
test -f "$APP/AppIcon60x60@3x.png"
test -x "$APP/ARISE"

echo "==> Zipping IPA"
cd "$BUILD"
zip -qry ARISE-HealthKit.ipa Payload
unzip -tq ARISE-HealthKit.ipa
ls -lh ARISE-HealthKit.ipa
echo "Done: $BUILD/ARISE-HealthKit.ipa"
