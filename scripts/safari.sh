#!/bin/sh
# Builds the small Mac app that carries the extension into Safari (safari/Colisee), signed with your Apple Development
# certificate, and puts it in /Applications: Safari keeps an extension that comes inside an app across restarts.
# Run it again after any change in extension/ (npm run safari).
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
project="$root/safari/Colisee/Colisee.xcodeproj"

# The Xcode project names the extension's files one by one: a new file in extension/ must be added to it too.
missing=0
for file in "$root"/extension/*; do
  name=$(basename "$file")
  if ! grep -q "\"../../../extension/$name\"" "$project/project.xcproj"; then
    echo "Not in the Safari project yet: extension/$name (add it in Xcode, to the Colisee Extension target)"
    missing=1
  fi
done
[ "$missing" = 0 ] || exit 1

version=$(node -p "require('$root/extension/manifest.json').version")
xcodebuild -project "$project" -scheme Colisee -configuration Release -destination 'platform=macOS,arch=arm64' \
  -derivedDataPath "$root/safari/build" -allowProvisioningUpdates -quiet MARKETING_VERSION="$version" build

lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
built="$root/safari/build/Build/Products/Release/Colisee.app"
app=/Applications/Colisee.app
first=yes
[ -d "$app" ] && first=no
rm -rf "$app"
ditto "$built" "$app"
# Xcode registers every app it builds, so Safari would list the build folder's copy as a second Colisée: only the
# one in /Applications stays.
pluginkit -r "$built/Contents/PlugIns/Colisee Extension.appex" 2>/dev/null || true
"$lsregister" -u "$built"
rm -rf "$built"
# Both copies have the same id, so taking the build folder's away also takes the installed one's place in Safari's
# list, a few seconds later (macOS notices the copy is gone on its own time): it is put back from /Applications once
# that has happened, and again if it still goes.
appex="$app/Contents/PlugIns/Colisee Extension.appex"
for attempt in 1 2 3; do
  sleep 4
  "$lsregister" -f "$app"
  pluginkit -a "$appex"
  sleep 2
  pluginkit -m -i dev.vumble.colisee.Extension | grep -q . && break
done
if [ "$first" = yes ]; then
  # Opened once, the app hands the extension to Safari and offers to open its settings to turn it on.
  open "$app"
fi
if ! pluginkit -m -i dev.vumble.colisee.Extension | grep -q .; then
  echo "Safari does not list the extension: open /Applications/Colisee.app once."
  exit 1
fi
echo "Colisée $version is in Safari: Settings, Extensions."
