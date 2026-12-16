#!/bin/sh
# Builds Colisée Texts (main.swift) into /Applications and registers the job the mail watcher starts it with. Signed with
# the Apple Development certificate, so a rebuild keeps the Full Disk Access you gave it.
# Uninstall: launchctl bootout gui/$(id -u)/dev.vumble.colisee-texts, then put the app and
# ~/Library/LaunchAgents/dev.vumble.colisee-texts.plist in the Trash.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
app="/Applications/Colisee Texts.app"
job=dev.vumble.colisee-texts
plist="$HOME/Library/LaunchAgents/$job.plist"
work=$(mktemp -d)

mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$work/AppIcon.iconset"
swiftc -O "$here/main.swift" -o "$app/Contents/MacOS/colisee-texts"
cp "$here/Info.plist" "$app/Contents/"
for size in 16 32 128 256; do
  icons="$here/../../safari/Colisee/Colisee/Assets.xcassets/AppIcon.appiconset"
  cp "$icons/mac-icon-$size@1x.png" "$work/AppIcon.iconset/icon_${size}x$size.png"
  cp "$icons/mac-icon-$size@2x.png" "$work/AppIcon.iconset/icon_${size}x$size@2x.png"
done
iconutil -c icns "$work/AppIcon.iconset" -o "$app/Contents/Resources/AppIcon.icns"
codesign --force --sign "Apple Development" --identifier "$job" "$app"
rm -r "$work"

# No times of its own: the mail watcher starts it at each check.
cat >"$plist" <<END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$job</string>
  <key>ProgramArguments</key>
  <array>
    <string>$app/Contents/MacOS/colisee-texts</string>
  </array>
</dict>
</plist>
END
launchctl bootout "gui/$(id -u)/$job" 2>/dev/null || true
# bootout returns before the old job is gone, and bootstrap fails until it is.
while launchctl print "gui/$(id -u)/$job" >/dev/null 2>&1; do sleep 0.2; done
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "Installed. Give it Full Disk Access once: System Settings, Privacy & Security, Full Disk Access, Colisée Texts."
