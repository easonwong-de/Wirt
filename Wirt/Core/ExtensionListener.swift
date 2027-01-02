import AppKit
import os.log

public final class ExtensionListener: NSObject, NSXPCListenerDelegate, HostXPCProtocol {
	public static let shared = ExtensionListener()

	private var listener: NSXPCListener?

	public func start() {
		guard listener == nil else { return }
		let listener = NSXPCListener(machServiceName: HostXPC.serviceName)
		listener.delegate = self
		listener.resume()
		self.listener = listener
		os_log(.default, "ExtensionListener resumed on Mach service: %@", HostXPC.serviceName)
	}

	public func showSettings(withReply reply: @escaping () -> Void) {
		Task { @MainActor in
			(NSApp.delegate as? AppDelegate)?.showSettings()
			reply()
		}
	}

	public func listener(
		_ listener: NSXPCListener, shouldAcceptNewConnection newConnection: NSXPCConnection
	) -> Bool {
		os_log(.default, "ExtensionListener accepting incoming connection")
		newConnection.exportedInterface = NSXPCInterface(with: HostXPCProtocol.self)
		newConnection.exportedObject = self
		newConnection.interruptionHandler = {
			os_log(.default, "ExtensionListener connection interrupted")
		}
		newConnection.invalidationHandler = {
			os_log(.default, "ExtensionListener connection invalidated")
		}
		newConnection.resume()
		return true
	}

	public func handleExtensionMessage(
		_ message: [String: Any], withReply reply: @escaping ([String: Any]) -> Void
	) {
		let type = message["type"] as? String ?? ""
		switch type {
		case "GET_INSTALLED_EXTENSIONS":
			Task { @MainActor in
				let extensions = self.getInstalledExtensionsPayload()
				reply(["status": "success", "extensions": extensions])
			}

		case "DISPATCH_ACTION_CLICK":
			let extId = message["extensionId"] as? String ?? ""
			let tab = message["tab"] as? [String: Any] ?? [:]
			Task { @MainActor in
				ExtensionRuntime.shared.dispatchActionClick(extensionId: extId, tabMetadata: tab)
				reply(["status": "success"])
			}

		case "GET_MATCHING_SCRIPTS":
			let pageUrl = message["url"] as? String ?? ""
			Task { @MainActor in
				let matching = ExtensionRuntime.shared.getMatchingScripts(for: pageUrl)
				reply(["matchingExtensions": matching])
			}

		case "RUNTIME_SEND_MESSAGE":
			let extId = message["extensionId"] as? String ?? ""
			let source = message["source"] as? [String: Any] ?? [:]
			let payload = message["payload"] ?? [:]
			Task { @MainActor in
				ExtensionRuntime.shared.dispatchRuntimeMessage(
					extensionId: extId, source: source, payload: payload
				) { result in
					reply(result)
				}
			}

		case "RUNTIME_PORT_CONNECT":
			let extId = message["extensionId"] as? String ?? ""
			let portId = message["portId"] as? String ?? ""
			let name = message["name"] as? String ?? ""
			let source = message["source"] as? [String: Any] ?? [:]
			Task { @MainActor in
				ExtensionRuntime.shared.dispatchPortConnect(
					extensionId: extId,
					portId: portId,
					name: name,
					sender: source,
					fromSafariClient: true
				)
				reply(["status": "success"])
			}

		case "RUNTIME_PORT_POST_MESSAGE":
			let extId = message["extensionId"] as? String ?? ""
			let portId = message["portId"] as? String ?? ""
			let payload = message["payload"] ?? [:]
			Task { @MainActor in
				ExtensionRuntime.shared.dispatchPortMessage(
					extensionId: extId,
					portId: portId,
					message: payload
				)
				reply(["status": "success"])
			}

		case "RUNTIME_PORT_DISCONNECT":
			let extId = message["extensionId"] as? String ?? ""
			let portId = message["portId"] as? String ?? ""
			Task { @MainActor in
				ExtensionRuntime.shared.dispatchPortDisconnect(
					extensionId: extId,
					portId: portId
				)
				reply(["status": "success"])
			}

		case "RUNTIME_PORT_GET_EVENTS":
			let extId = message["extensionId"] as? String ?? ""
			let portId = message["portId"] as? String ?? ""
			let sinceSeq = message["sinceSeq"] as? Int
			Task { @MainActor in
				let result = ExtensionRuntime.shared.getPortEvents(
					extensionId: extId, portId: portId, sinceSeq: sinceSeq)
				reply([
					"status": "success",
					"seq": result.seq,
					"events": result.events,
				])
			}

		case "STORAGE_GET":
			let extId = message["extensionId"] as? String ?? ""
			let area = message["area"] as? String ?? "local"
			let keys = message["keys"]
			let data = ExtensionStorage.shared.get(extensionId: extId, area: area, keys: keys)
			reply(["status": "success", "data": data])

		case "STORAGE_SET":
			let extId = message["extensionId"] as? String ?? ""
			let items = message["items"] as? [String: Any] ?? [:]
			let area = message["area"] as? String ?? "local"
			let changes = ExtensionStorage.shared.set(extensionId: extId, area: area, items: items)
			dispatchStorageChanges(changes, for: extId, areaName: area)
			reply(["status": "success"])

		case "STORAGE_REMOVE":
			let extId = message["extensionId"] as? String ?? ""
			let keys = message["keys"] as? [String] ?? []
			let area = message["area"] as? String ?? "local"
			let changes = ExtensionStorage.shared.remove(extensionId: extId, area: area, keys: keys)
			dispatchStorageChanges(changes, for: extId, areaName: area)
			reply(["status": "success"])

		case "STORAGE_CLEAR":
			let extId = message["extensionId"] as? String ?? ""
			let area = message["area"] as? String ?? "local"
			let changes = ExtensionStorage.shared.clear(extensionId: extId, area: area)
			dispatchStorageChanges(changes, for: extId, areaName: area)
			reply(["status": "success"])

		case "STORAGE_GET_BYTES_IN_USE":
			let extId = message["extensionId"] as? String ?? ""
			let area = message["area"] as? String ?? "local"
			let keys = message["keys"]
			let bytes = ExtensionStorage.shared.getBytesInUse(
				extensionId: extId, area: area, keys: keys)
			reply(["status": "success", "bytes": bytes])

		case "STORAGE_GET_CHANGES":
			let extId = message["extensionId"] as? String ?? ""
			let sinceRevision = message["sinceRevision"] as? Int
			let result = ExtensionStorage.shared.getChanges(
				extensionId: extId, sinceRevision: sinceRevision)
			reply([
				"status": "success",
				"revision": result.revision,
				"events": result.events,
			])

		case "SYNC_TABS":
			let tabs = message["tabs"] as? [[String: Any]] ?? []
			Task { @MainActor in
				ExtensionRuntime.shared.updateTabs(tabs)
				reply(["status": "success"])
			}

		case "GET_POPUP_RESOURCES":
			let extId = message["extensionId"] as? String ?? ""
			let popupPath = message["popupPath"] as? String ?? ""
			let port = ExtensionServer.shared.port
			let token = ExtensionServer.shared.sessionToken
			let cleanedPath = popupPath.hasPrefix("/") ? String(popupPath.dropFirst()) : popupPath
			let popupUrl = "http://127.0.0.1:\(port)/\(token)/\(extId)/\(cleanedPath)"
			reply(["status": "success", "url": popupUrl, "port": Int(port)])

		case "INSTALL_PACKAGE_FROM_URL":
			let downloadUrl = message["downloadUrl"] as? String ?? ""
			if let url = URL(string: downloadUrl) {
				Task {
					do {
						let descriptor = try await ExtensionInstaller.shared.ingest(from: url)
						await MainActor.run {
							let dir = ExtensionInstaller.shared.storageDirectory
								.appendingPathComponent(
									descriptor.id, isDirectory: true)
							let reason =
								ExtensionStorage.shared.hasStorage(for: descriptor.id)
								? "update" : "install"
							ExtensionRuntime.shared.startBackgroundRuntime(
								for: descriptor, directory: dir, installReason: reason)
							AppState.shared.loadInstalledExtensions()
						}
						reply([
							"status": "success", "extensionId": descriptor.id,
							"name": descriptor.name,
						])
					} catch {
						reply(["status": "error", "message": error.localizedDescription])
					}
				}
			} else {
				reply(["status": "error", "message": "Invalid URL"])
			}

		case "OPEN_HOST_APP":
			Task { @MainActor in
				(NSApp.delegate as? AppDelegate)?.showSettings()
				reply(["status": "success"])
			}

		case "UNINSTALL_PACKAGE":
			let extId = message["extensionId"] as? String ?? ""
			guard !extId.isEmpty else {
				reply(["status": "error", "message": "Missing extensionId"])
				return
			}
			Task { @MainActor in
				ExtensionRuntime.shared.stopBackgroundRuntime(for: extId)
				do {
					try ExtensionInstaller.shared.uninstall(extensionId: extId)
					ExtensionStorage.shared.deleteStorage(for: extId)
					AppState.shared.loadInstalledExtensions()
					reply(["status": "success", "extensionId": extId])
				} catch {
					reply(["status": "error", "message": error.localizedDescription])
				}
			}

		default:
			reply(["status": "unknown_message", "type": type])
		}
	}

	private func dispatchStorageChanges(
		_ changes: [String: [String: Any]], for extensionId: String, areaName: String
	) {
		guard !changes.isEmpty,
			let json = try? JSONSerialization.data(withJSONObject: changes)
		else { return }
		Task { @MainActor in
			if let decoded = try? JSONSerialization.jsonObject(with: json)
				as? [String: [String: Any]]
			{
				ExtensionRuntime.shared.dispatchStorageChanged(
					extensionId: extensionId, changes: decoded, areaName: areaName)
			}
		}
	}

	@MainActor
	private func getInstalledExtensionsPayload() -> [[String: Any]] {
		let storageDir = ExtensionInstaller.shared.storageDirectory
		guard
			let items = try? FileManager.default.contentsOfDirectory(
				at: storageDir, includingPropertiesForKeys: nil)
		else {
			return []
		}
		var results: [[String: Any]] = []
		for item in items where item.hasDirectoryPath {
			if let desc = try? ExtensionInstaller.shared.parseManifest(
				in: item, fallbackId: item.lastPathComponent)
			{
				var actionType = "none"
				var popupPath = ""
				if let action = desc.action {
					if let pop = action.defaultPopup, !pop.isEmpty {
						actionType = "popup"
						popupPath = pop
					} else {
						actionType = "click"
					}
				}
				results.append([
					"id": desc.id,
					"name": desc.name,
					"description": desc.description,
					"version": desc.version,
					"actionType": actionType,
					"popupPath": popupPath,
					"badgeText": "",
					"badgeColor": "#0071e3",
					"iconUrl": desc.iconUrl ?? "",
				])
			}
		}
		return results
	}
}
