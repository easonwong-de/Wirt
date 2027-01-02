import Foundation
import os.log

public final class ExtensionStorage: Sendable {
	public static let shared = ExtensionStorage()

	public let baseDirectory: URL

	private let queue = DispatchQueue(
		label: "\(HostXPC.serviceName).ExtensionStorage", attributes: .concurrent)

	private var sessionStores: [String: [String: Any]] = [:]
	private var revisions: [String: Int] = [:]
	private var changeHistory:
		[String: [(revision: Int, areaName: String, changes: [String: [String: Any]])]] = [:]
	private let maxChangeHistory = 50

	private init() {
		let appSupport =
			FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
			?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(
				"Library/Application Support")
		#if DEBUG
			let subDirectory = "WirtDebug"
		#else
			let subDirectory = "Wirt"
		#endif
		let storageDir = appSupport.appendingPathComponent(
			"\(subDirectory)/Storage", isDirectory: true)
		try? FileManager.default.createDirectory(at: storageDir, withIntermediateDirectories: true)
		self.baseDirectory = storageDir
	}

	public func hasStorage(for extensionId: String) -> Bool {
		queue.sync {
			FileManager.default.fileExists(atPath: fileURL(for: extensionId, area: "local").path)
				|| FileManager.default.fileExists(atPath: fileURL(for: extensionId, area: "sync").path)
		}
	}

	public func get(extensionId: String, area: String = "local", keys: Any?) -> [String: Any] {
		queue.sync {
			let store = loadStore(for: extensionId, area: area)
			guard let keys = keys else {
				return store
			}

			if let singleKey = keys as? String {
				if singleKey.isEmpty {
					return store
				}
				if let val = store[singleKey] {
					return [singleKey: val]
				}
				return [:]
			}

			if let keyList = keys as? [String] {
				var result: [String: Any] = [:]
				for k in keyList {
					if let val = store[k] {
						result[k] = val
					}
				}
				return result
			}

			if let keyDict = keys as? [String: Any] {
				var result = keyDict
				for (k, val) in store where keyDict[k] != nil {
					result[k] = val
				}
				return result
			}

			return store
		}
	}

	public func getChanges(extensionId: String, sinceRevision: Int?) -> (
		revision: Int, events: [[String: Any]]
	) {
		queue.sync {
			let key = extensionId.lowercased()
			let currentRev = revisions[key] ?? 0
			guard let since = sinceRevision else {
				return (currentRev, [])
			}
			let history = changeHistory[key] ?? []
			let events: [[String: Any]] = history
				.filter { $0.revision > since }
				.map {
					[
						"revision": $0.revision,
						"areaName": $0.areaName,
						"changes": $0.changes,
					]
				}
			return (currentRev, events)
		}
	}

	private func recordChanges(
		_ changes: [String: [String: Any]], for extensionId: String, areaName: String = "local"
	) {
		guard !changes.isEmpty else { return }
		let key = extensionId.lowercased()
		let nextRev = (revisions[key] ?? 0) + 1
		revisions[key] = nextRev
		var history = changeHistory[key] ?? []
		history.append((revision: nextRev, areaName: areaName, changes: changes))
		if history.count > maxChangeHistory {
			history.removeFirst(history.count - maxChangeHistory)
		}
		changeHistory[key] = history
	}

	@discardableResult
	public func set(extensionId: String, area: String = "local", items: [String: Any]) -> [String:
		[String: Any]]
	{
		queue.sync(flags: .barrier) {
			var store = self.loadStore(for: extensionId, area: area)
			var changes: [String: [String: Any]] = [:]
			for (k, v) in items {
				var change: [String: Any] = ["newValue": v]
				if let oldValue = store[k] {
					change["oldValue"] = oldValue
				}
				changes[k] = change
				store[k] = v
			}
			self.persistStore(store, for: extensionId, area: area)
			self.recordChanges(changes, for: extensionId, areaName: area)
			return changes
		}
	}

	@discardableResult
	public func remove(extensionId: String, area: String = "local", keys: [String]) -> [String:
		[String: Any]]
	{
		queue.sync(flags: .barrier) {
			var store = self.loadStore(for: extensionId, area: area)
			var changes: [String: [String: Any]] = [:]
			for k in keys {
				if let oldValue = store.removeValue(forKey: k) {
					changes[k] = ["oldValue": oldValue]
				}
			}
			self.persistStore(store, for: extensionId, area: area)
			self.recordChanges(changes, for: extensionId, areaName: area)
			return changes
		}
	}

	@discardableResult
	public func clear(extensionId: String, area: String = "local") -> [String: [String: Any]] {
		queue.sync(flags: .barrier) {
			let oldStore = self.loadStore(for: extensionId, area: area)
			var changes: [String: [String: Any]] = [:]
			for (k, oldValue) in oldStore {
				changes[k] = ["oldValue": oldValue]
			}
			self.persistStore([:], for: extensionId, area: area)
			self.recordChanges(changes, for: extensionId, areaName: area)
			return changes
		}
	}

	public func getBytesInUse(extensionId: String, area: String = "local", keys: Any?) -> Int {
		let data = get(extensionId: extensionId, area: area, keys: keys)
		guard JSONSerialization.isValidJSONObject(data),
			let json = try? JSONSerialization.data(withJSONObject: data)
		else {
			return 0
		}
		return json.count
	}

	public func deleteStorage(for extensionId: String) {
		queue.async(flags: .barrier) {
			self.sessionStores.removeValue(forKey: extensionId.lowercased())
			try? FileManager.default.removeItem(at: self.fileURL(for: extensionId, area: "local"))
			try? FileManager.default.removeItem(at: self.fileURL(for: extensionId, area: "sync"))
		}
	}

	private func fileURL(for extensionId: String, area: String = "local") -> URL {
		let safeName = sanitizeIdentifier(extensionId)
		let suffix = area == "sync" ? ".sync.json" : ".json"
		return baseDirectory.appendingPathComponent("\(safeName)\(suffix)")
	}

	private func loadStore(for extensionId: String, area: String = "local") -> [String: Any] {
		if area == "managed" {
			return [:]
		}
		if area == "session" {
			return sessionStores[extensionId.lowercased()] ?? [:]
		}
		let url = fileURL(for: extensionId, area: area)
		guard let data = try? Data(contentsOf: url),
			let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
		else {
			return [:]
		}
		return json
	}

	private func persistStore(
		_ store: [String: Any], for extensionId: String, area: String = "local"
	) {
		if area == "managed" {
			return
		}
		if area == "session" {
			sessionStores[extensionId.lowercased()] = store
			return
		}
		let url = fileURL(for: extensionId, area: area)
		guard JSONSerialization.isValidJSONObject(store),
			let data = try? JSONSerialization.data(withJSONObject: store, options: [.prettyPrinted])
		else {
			return
		}
		try? data.write(to: url, options: .atomic)
	}

	private func sanitizeIdentifier(_ id: String) -> String {
		let pattern = "[^a-zA-Z0-9._@-]"
		return id.replacingOccurrences(of: pattern, with: "_", options: .regularExpression)
	}
}
