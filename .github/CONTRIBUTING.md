# Contributing

Thank you for your interest in contributing to Wirt.

## Prerequisites

Ensure the following tools are installed:

- **macOS:** macOS 14.0 or later
- **Xcode:** Xcode 15.0 or later
- **Bun:** [Bun](https://bun.sh/) 1.5 or later
- **Safari:** Safari with developer settings enabled
- **swift-format:** [swift-format](https://github.com/swiftlang/swift-format) (`brew install swift-format`)

## Project Structure

```mermaid
treeView-beta
├── Wirt/ ## macOS host application
│   ├── Assets.xcassets/ ## application asset catalogue
│   ├── LaunchAgents/ ## background launch agent configuration
│   ├── Models/ ## data models and representations
│   ├── Protocols/ ## XPC communication protocol
│   ├── Resources/ ## host bundle resources and shims
│   ├── Core/ ## installer, runtime, and XPC listener services
│   ├── ContentView.swift ## host application SwiftUI view
│   ├── Info.plist ## host application property list
│   ├── Wirt.entitlements ## host application security entitlements
│   └── WirtApp.swift ## host application entry point
├── WirtExtension/ ## Safari extension companion target
│   ├── ExtensionHandler.swift ## native messaging handler
│   ├── Info.plist ## companion extension property list
│   ├── WirtExtension.entitlements ## companion extension security entitlements
│   └── WebExtension/ ## WXT companion extension source
└── Wirt.xcodeproj/ ## Xcode project configuration
```

## Build Instructions

Xcode triggers Bun and WXT automatically before bundling the companion extension.

### Xcode

Open `Wirt.xcodeproj` and select the `Wirt` scheme:

- **Debug build:** **Product > Run** (`Cmd + R`)
- **Release build:** **Product > Archive**
- **Format (Swift only):** **Editor > Structure > Format File with 'swift-format'** (`Ctrl + Shift + I`)
- **Clean up (Xcode only):** **Product > Clean Build Folder…** (`Shift + Cmd + K`)

### VS Code

Open the repository folder and select **Terminal > Run Task…**:

- **Debug build:** **Build (Debug)** (`Cmd + Shift + B`)
- **Release build:** **Build (Release)**
- **Format:** **Format Code**
- **Clean up:** **Cleanup**

### CLI

Run from the repository root:

- **Debug build:**

  ```bash
  xcodebuild -project Wirt.xcodeproj -scheme Wirt -configuration Debug build
  ```

- **Release build:**

  ```bash
  xcodebuild -project Wirt.xcodeproj -scheme Wirt -configuration Release build
  ```

- **Format:**

  ```bash
  bash scripts/format.sh
  ```

- **Clean up:**

  ```bash
  bash scripts/cleanup.sh
  ```

## Local Testing in Safari

1. In Safari, navigate to **Develop > Allow Unsigned Extensions** (enable develop menu in **Settings > Advanced** if hidden).
2. Open **Safari > Settings > Extensions** and tick the checkbox next to **Wirt**.
3. Install any extension package from the [Chrome Web Store](https://chromewebstore.google.com) or [Firefox Add-ons](https://addons.mozilla.org).
4. Click the **Wirt** toolbar icon to manage installed extensions or open individual extension popups.
