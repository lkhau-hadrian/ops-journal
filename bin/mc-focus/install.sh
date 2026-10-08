#!/usr/bin/env bash
# Build MC Focus into ~/.ops/MC Focus.app and run it at login.
#   bin/mc-focus/install.sh          build, install, start
#   bin/mc-focus/install.sh --learn  forget the key; the next key pressed becomes it
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"; OPS="${OPS_HOME:-$HOME/.ops}"
APP="$OPS/MC Focus.app"; LA="$HOME/Library/LaunchAgents/com.opsjournal.mc-focus.plist"
if [ "${1:-}" = "--learn" ]; then rm -f "$OPS/mc-focus.json"; launchctl kickstart -k "gui/$(id -u)/com.opsjournal.mc-focus"; echo "press the key you want"; exit 0; fi
mkdir -p "$APP/Contents/MacOS"
swiftc -O "$DIR/main.swift" -o "$APP/Contents/MacOS/mc-focus"
cat > "$APP/Contents/Info.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.opsjournal.mc-focus</string><key>CFBundleName</key><string>MC Focus</string>
<key>CFBundleExecutable</key><string>mc-focus</string><key>LSUIElement</key><true/>
<key>NSAppleEventsUsageDescription</key><string>Brings the Mission Control window in Chrome to the front.</string>
</dict></plist>
PL
codesign --force --sign - "$APP" >/dev/null 2>&1
cat > "$LA" <<PL
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.opsjournal.mc-focus</string>
<key>ProgramArguments</key><array><string>$APP/Contents/MacOS/mc-focus</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)/com.opsjournal.mc-focus" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$LA"
echo "installed: $APP"
