#!/usr/bin/env bash
set -eo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> Terminating running Wirt (Debug) processes..."
pkill -f "Wirt \(Debug\)\.app/Contents/MacOS/Wirt \(Debug\)" 2>/dev/null || true
pkill -f "Wirt \(Debug\)\.app/Contents/PlugIns/WirtExtension" 2>/dev/null || true

echo "==> Unloading debug launch agent..."
UID_VAL=$(id -u)
launchctl bootout "gui/${UID_VAL}/de.easonwong.Wirt.debug.agent" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/de.easonwong.Wirt.debug.agent.plist"

echo "==> Unregistering debug Safari extension..."
PLUGINS=$(pluginkit -m -A -v 2>/dev/null | grep -E "de\.easonwong\.Wirt\.debug\.Extension" | grep -o '/.*WirtExtension\.appex' || true)
if [ -n "$PLUGINS" ]; then
	while IFS= read -r plugin; do
		if [ -n "$plugin" ]; then
			pluginkit -r "$plugin" 2>/dev/null || true
			app_path="${plugin%/Contents/PlugIns/WirtExtension.appex}"
			if [ -d "$app_path" ]; then
				/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -u "$app_path" 2>/dev/null || true
			fi
		fi
	done <<< "$PLUGINS"
fi

echo "==> Cleaning debug application and extension storage..."
rm -rf "$HOME/Library/Application Support/WirtDebug"
rm -rf "$HOME/Library/Containers/de.easonwong.Wirt.debug.Extension"

echo "==> Cleaning WebExtension build artifacts..."
rm -rf WirtExtension/WebExtension/.output WirtExtension/WebExtension/.wxt
rm -rf TestExtension/.output TestExtension/.wxt

echo "==> Cleaning Xcode Debug build artifacts..."
xcodebuild -project Wirt.xcodeproj -scheme Wirt -configuration Debug -destination 'platform=macOS' clean -quiet
