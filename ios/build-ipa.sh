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
WIDGETS="$APP/PlugIns/ARISEWidgets.appex"
test ! -d "$APP/Watch"
test -x "$WIDGETS/ARISEWidgets"
test -s "$WIDGETS/data.js"
for script in scoring health-model data; do
  cmp "$WIDGETS/$script.js" "$APP/Web/js/$script.js"
done
test -s "$APP/Web/js/score-details.js"
test -s "$APP/Web/assets/icons/altar-star-stream.png"
test ! -e "$APP/Web/js/coach.js"
test ! -e "$APP/Web/js/nutrition.js"
test -s "$APP/Web/js/profile.js"
test -d "$APP/Metadata.appintents"
test -s "$APP/PrivacyInfo.xcprivacy"
test "$(plutil -extract CFBundleDisplayName raw "$APP/Info.plist")" = "ALTAR"
test -s "$WIDGETS/night-gate.png"
test "$(plutil -extract NSExtension.NSExtensionPointIdentifier raw "$WIDGETS/Info.plist")" = "com.apple.widgetkit-extension"
for target in "$WIDGETS" "$APP"; do
  # The sideload signer replaces this temporary prefix with the selected team.
  identifier=$(plutil -extract CFBundleIdentifier raw "$target/Info.plist")
  template=ios/ARISE/Glances/Hydration.entitlements
  if [ "$target" = "$APP" ]; then template=ios/ARISE/ARISE/ARISE.entitlements; fi
  rights="$BUILD/$identifier.entitlements"
  sed -e 's/$(AppIdentifierPrefix)/AAAAAAAAAA./g' -e 's/$(PRODUCT_BUNDLE_IDENTIFIER)/'"$identifier"'/g' \
    "$template" > "$rights"
  codesign --force --sign - --entitlements "$rights" "$target"
  codesign --verify --strict "$target"
done
# codesign display output varies by Xcode version. Check its entitlement
# listing for the key and ship the original plist for re-signing.
codesign -d --entitlements - "$APP" 2>&1 | grep -aF 'com.apple.developer.healthkit'
test "$(plutil -extract CFBundleVersion raw "$APP/Info.plist")" = "$(plutil -extract CFBundleVersion raw "$WIDGETS/Info.plist")"
grep -q 'com.apple.developer.healthkit.background-delivery' "$rights"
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
