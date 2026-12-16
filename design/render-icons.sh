#!/bin/sh
# Renders design/app-icon.svg everywhere the icon shows, with headless Chrome and sips (macOS): the site, the phone's
# home screen, the Safari app (all full bleed: the system rounds them), and the browser tab and the extension (corners
# already rounded). Run it after changing the SVG, then npm run safari.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
work=$(mktemp -d)

sed 's/<rect width="1024" height="1024" /&rx="224" /' "$root/design/app-icon.svg" >"$work/rounded.svg"
cp "$root/design/app-icon.svg" "$work/square.svg"
for shape in square rounded; do
  printf '<html><body style="margin:0"><img src="%s.svg" width="1024" height="1024"></body></html>' "$shape" \
    >"$work/$shape.html"
  "$chrome" --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --user-data-dir="$work/profile" \
    --default-background-color=00000000 --window-size=1024,1024 --screenshot="$work/$shape.png" \
    "file://$work/$shape.html" 2>/dev/null
done

# draw <square or rounded> <size> <file>
draw() {
  sips -z "$2" "$2" "$work/$1.png" --out "$root/$3" >/dev/null
}

draw square 180 public/apple-touch-icon.png
draw square 192 public/icon-192.png
draw square 512 public/icon-512.png
cp "$work/rounded.svg" "$root/public/favicon.svg"
for size in 16 32 48 128; do
  draw rounded "$size" "extension/icons/icon-$size.png"
done
app=safari/Colisee/Colisee
for size in 16 32 128 256 512; do
  draw square "$size" "$app/Assets.xcassets/AppIcon.appiconset/mac-icon-$size@1x.png"
  draw square "$((size * 2))" "$app/Assets.xcassets/AppIcon.appiconset/mac-icon-$size@2x.png"
done
draw square 256 "$app/Resources/Icon.png"
rm -r "$work"
