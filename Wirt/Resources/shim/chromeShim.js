(() => {
	const extId = window.__HOST_EXTENSION_ID__ || "unknown";

	const pendingCallbacks = new Map();
	let requestCounter = 0;

	const hasHostBridge =
		typeof window.webkit !== "undefined" &&
		window.webkit?.messageHandlers?.hostBridge != null;

	function callHostBridge(api, payload) {
		return new Promise((resolve, reject) => {
			const requestId = `${extId}_${Date.now()}_${++requestCounter}`;
			pendingCallbacks.set(requestId, { resolve, reject });

			if (hasHostBridge) {
				window.webkit.messageHandlers.hostBridge.postMessage({
					api,
					extensionId: extId,
					requestId,
					...payload,
				});
				return;
			}

			if (window.parent && window.parent !== window) {
				window.parent.postMessage(
					{
						type: "WIRT_POPUP_BRIDGE_REQUEST",
						extensionId: extId,
						requestId,
						api,
						...payload,
					},
					"*",
				);
				return;
			}

			pendingCallbacks.delete(requestId);
			reject(new Error("Bridge unavailable"));
		});
	}

	if (!hasHostBridge) {
		const reportPopupHeight = () => {
			if (!window.parent || window.parent === window || !document.body) {
				return;
			}
			const height = Math.ceil(
				document.body.getBoundingClientRect().height ||
					document.body.offsetHeight ||
					0,
			);
			if (height > 0) {
				window.parent.postMessage(
					{ type: "WIRT_POPUP_RESIZE", height },
					"*",
				);
			}
		};
		window.addEventListener("load", reportPopupHeight);
		if (typeof ResizeObserver === "function") {
			const observer = new ResizeObserver(reportPopupHeight);
			const attach = () => {
				if (document.body) {
					observer.observe(document.body);
					reportPopupHeight();
				}
			};
			if (document.body) {
				attach();
			} else {
				window.addEventListener("DOMContentLoaded", attach, {
					once: true,
				});
			}
		}

		window.addEventListener("message", (event) => {
			const data = event.data;
			if (!data) return;
			if (data.type === "WIRT_STORAGE_CHANGED") {
				window.__wirtDispatchStorageChanged(data);
				return;
			}
			if (data.type === "WIRT_PORT_MESSAGE") {
				window.__wirtDispatchPortMessage(data);
				return;
			}
			if (data.type === "WIRT_PORT_DISCONNECT") {
				window.__wirtDispatchPortDisconnect(data);
				return;
			}
			if (data.type !== "WIRT_POPUP_BRIDGE_RESPONSE") return;
			const entry = pendingCallbacks.get(data.requestId);
			if (!entry) return;
			pendingCallbacks.delete(data.requestId);
			if (data.error) {
				entry.reject(new Error(data.error));
			} else {
				entry.resolve(data.result);
			}
		});
	}

	const originalConsole = {
		log: console.log.bind(console),
		info: console.info.bind(console),
		warn: console.warn.bind(console),
		error: console.error.bind(console),
	};

	function forwardConsole(level, args) {
		if (!hasHostBridge) return;
		try {
			const serialized = Array.from(args)
				.map((arg) => {
					if (typeof arg === "string") return arg;
					try {
						return JSON.stringify(arg, null, 2);
					} catch {
						return String(arg);
					}
				})
				.join(" ");

			window.webkit.messageHandlers.hostBridge.postMessage({
				api: "console.log",
				extensionId: extId,
				level,
				message: serialized,
			});
		} catch {
			return;
		}
	}

	console.log = (...args) => {
		originalConsole.log(...args);
		forwardConsole("log", args);
	};
	console.info = (...args) => {
		originalConsole.info(...args);
		forwardConsole("info", args);
	};
	console.warn = (...args) => {
		originalConsole.warn(...args);
		forwardConsole("warn", args);
	};
	console.error = (...args) => {
		originalConsole.error(...args);
		forwardConsole("error", args);
	};

	const activePorts = new Map();

	window.__wirtDispatchPortConnect = (envelope) => {
		const { portId, name, sender } = envelope;
		const port = createPort(portId, name, sender);
		activePorts.set(portId, port);
		for (const listener of shim.runtime.onConnect.listeners) {
			try {
				listener(port);
			} catch (err) {
				console.error("[Wirt:Shim] onConnect listener error:", err);
			}
		}
	};

	window.__wirtDispatchPortMessage = (envelope) => {
		const { portId, message } = envelope;
		const port = activePorts.get(portId);
		if (!port) return;
		for (const listener of port.onMessage.listeners) {
			try {
				listener(message, port);
			} catch (err) {
				console.error("[Wirt:Shim] port.onMessage error:", err);
			}
		}
	};

	window.__wirtDispatchPortDisconnect = (envelope) => {
		const { portId } = envelope;
		const port = activePorts.get(portId);
		if (!port) return;
		activePorts.delete(portId);
		for (const listener of port.onDisconnect.listeners) {
			try {
				listener(port);
			} catch (err) {
				console.error("[Wirt:Shim] port.onDisconnect error:", err);
			}
		}
	};

	function createPort(portId, name, sender) {
		let queue = Promise.resolve();
		const enqueue = (api, payload) => {
			queue = queue
				.then(() => callHostBridge(api, payload))
				.catch(() => {});
			return queue;
		};
		return {
			name: name || "",
			sender: sender || { id: extId },
			onMessage: {
				listeners: new Set(),
				addListener(fn) {
					this.listeners.add(fn);
				},
				removeListener(fn) {
					this.listeners.delete(fn);
				},
				hasListener(fn) {
					return this.listeners.has(fn);
				},
			},
			onDisconnect: {
				listeners: new Set(),
				addListener(fn) {
					this.listeners.add(fn);
				},
				removeListener(fn) {
					this.listeners.delete(fn);
				},
				hasListener(fn) {
					return this.listeners.has(fn);
				},
			},
			postMessage(msg) {
				enqueue("runtime.portPostMessage", {
					portId,
					message: msg,
				});
			},
			disconnect() {
				activePorts.delete(portId);
				enqueue("runtime.portDisconnect", { portId });
			},
			_enqueue: enqueue,
		};
	}

	window.__wirtDispatchRuntimeInstalled = (details) => {
		for (const listener of shim.runtime.onInstalled.listeners) {
			try {
				listener(details || { reason: "install" });
			} catch (err) {
				console.error("[Wirt:Shim] onInstalled listener error:", err);
			}
		}
	};

	window.__wirtBridgeCallback = (requestId, result, error) => {
		const entry = pendingCallbacks.get(requestId);
		if (!entry) return;
		pendingCallbacks.delete(requestId);
		if (error) {
			entry.reject(new Error(error));
		} else {
			entry.resolve(result);
		}
	};

	window.__wirtDispatchStorageChanged = (envelope) => {
		const { changes, areaName } = envelope;
		for (const listener of shim.storage.onChanged.listeners) {
			try {
				listener(changes, areaName || "local");
			} catch (err) {
				console.error("[Wirt:Shim] storage.onChanged listener error:", err);
			}
		}
	};

	window.__wirtDispatchRuntimeMessage = (envelope) => {
		const { correlationId, message, sender } = envelope;
		let isAsync = false;
		let replySent = false;

		const sendResponse = (payload) => {
			if (replySent) return;
			replySent = true;
			if (hasHostBridge) {
				window.webkit.messageHandlers.hostBridge.postMessage({
					api: "runtime.onMessage.reply",
					callbackId: correlationId,
					payload: payload ?? {},
				});
			}
		};

		for (const listener of shim.runtime.onMessage.listeners) {
			try {
				const result = listener(message, sender, sendResponse);
				if (result === true) {
					isAsync = true;
				}
			} catch (err) {
				console.error("[Wirt:Shim] onMessage listener error:", err);
			}
		}

		if (!isAsync && !replySent) {
			sendResponse({});
		}
	};

	function makeStorageArea(area) {
		return {
			get(keys, cb) {
				const promise = callHostBridge("storage.get", {
					area,
					keys: keys ?? null,
				});
				if (typeof cb === "function") {
					promise.then((res) => cb(res)).catch(() => cb({}));
				}
				return promise;
			},
			set(items, cb) {
				const promise = callHostBridge("storage.set", {
					area,
					items: items ?? {},
				});
				if (typeof cb === "function") {
					promise.then(() => cb()).catch(() => cb());
				}
				return promise;
			},
			remove(keys, cb) {
				const keyList = Array.isArray(keys) ? keys : [keys];
				const promise = callHostBridge("storage.remove", {
					area,
					keys: keyList,
				});
				if (typeof cb === "function") {
					promise.then(() => cb()).catch(() => cb());
				}
				return promise;
			},
			clear(cb) {
				const promise = callHostBridge("storage.clear", { area });
				if (typeof cb === "function") {
					promise.then(() => cb()).catch(() => cb());
				}
				return promise;
			},
		};
	}

	const shim = {
		runtime: {
			id: extId,
			sendMessage: (targetExtId, message, options, responseCallback) => {
				let msg = message;
				let cb = responseCallback;
				if (typeof targetExtId !== "string") {
					cb = message;
					msg = targetExtId;
				}
				const promise = callHostBridge("runtime.sendMessage", {
					payload: msg,
				});
				if (typeof cb === "function") {
					promise.then((res) => cb(res)).catch(() => cb(null));
				}
				return promise;
			},
			onMessage: {
				listeners: new Set(),
				addListener(fn) {
					this.listeners.add(fn);
				},
				removeListener(fn) {
					this.listeners.delete(fn);
				},
				hasListener(fn) {
					return this.listeners.has(fn);
				},
			},
			connect: (extensionId, connectInfo) => {
				let targetId = extId;
				let info = connectInfo;
				if (typeof extensionId === "object" && extensionId !== null) {
					info = extensionId;
				} else if (typeof extensionId === "string") {
					targetId = extensionId;
				}
				const portId = `${extId}_port_${Date.now()}_${++requestCounter}`;
				const port = createPort(portId, info?.name || "", {
					id: extId,
				});
				activePorts.set(portId, port);
				port._enqueue("runtime.portConnect", {
					extensionId: targetId,
					portId,
					name: info?.name || "",
				});
				return port;
			},
			onInstalled: {
				listeners: new Set(),
				addListener(fn) {
					this.listeners.add(fn);
				},
				removeListener(fn) {
					this.listeners.delete(fn);
				},
				hasListener(fn) {
					return this.listeners.has(fn);
				},
			},
			onConnect: {
				listeners: new Set(),
				addListener(fn) {
					this.listeners.add(fn);
				},
				removeListener(fn) {
					this.listeners.delete(fn);
				},
				hasListener(fn) {
					return this.listeners.has(fn);
				},
			},
			getURL: (path) => {
				const encodedId = encodeURIComponent(extId);
				return `ext-bg://${encodedId}/${(path || "").replace(/^\//, "")}`;
			},
			openOptionsPage: (callback) => {
				const promise = callHostBridge("runtime.openOptionsPage", {});
				if (typeof callback === "function") {
					promise.then(() => callback()).catch(() => callback());
				}
				return promise;
			},
		},
		storage: {
			local: makeStorageArea("local"),
			sync: makeStorageArea("sync"),
			onChanged: {
				listeners: new Set(),
				addListener(fn) {
					this.listeners.add(fn);
				},
				removeListener(fn) {
					this.listeners.delete(fn);
				},
			},
		},
		action: {
			setBadgeText: (details) => {
				return callHostBridge("action.setBadgeText", {
					text: details.text,
				});
			},
			setBadgeBackgroundColor: (details) => {
				return callHostBridge("action.setBadgeBackgroundColor", {
					color: details.color,
				});
			},
			onClicked: {
				listeners: new Set(),
				addListener(fn) {
					this.listeners.add(fn);
				},
				removeListener(fn) {
					this.listeners.delete(fn);
				},
			},
		},
		tabs: {
			query: (queryInfo) => {
				return callHostBridge("tabs.query", { queryInfo }).catch(
					() => [],
				);
			},
		},
		i18n: {
			getMessage: (messageName, substitutions) => {
				if (!messageName) return "";
				const messages = window.__HOST_I18N_MESSAGES__ || {};
				const key = String(messageName).toLowerCase();
				let msg = messages[key];
				if (typeof msg !== "string") {
					if (key === "@@extension_id") return extId;
					if (key === "@@ui_locale")
						return navigator.language || "en";
					if (key === "@@bidi_dir") return "ltr";
					if (key === "@@bidi_reversed_dir") return "rtl";
					return "";
				}
				if (substitutions) {
					const subs = Array.isArray(substitutions)
						? substitutions
						: [substitutions];
					for (let i = 0; i < subs.length; i++) {
						msg = msg.replace(
							new RegExp(`\\$${i + 1}`, "g"),
							String(subs[i]),
						);
					}
				}
				return msg;
			},
			getUILanguage: () => navigator.language || "en",
			getAcceptLanguages: (cb) => {
				const langs = Array.from(navigator.languages || ["en"]);
				if (typeof cb === "function") cb(langs);
				return Promise.resolve(langs);
			},
		},
	};

	window.chrome = shim;
	window.browser = shim;
})();
