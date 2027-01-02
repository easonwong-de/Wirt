(() => {
	if (typeof globalThis.requestIdleCallback !== "function") {
		globalThis.requestIdleCallback = (cb, options) => {
			const start = Date.now();
			const delay =
				options && typeof options.timeout === "number"
					? Math.min(Math.max(options.timeout, 0), 50)
					: 1;
			return setTimeout(() => {
				cb({
					didTimeout: false,
					timeRemaining: () => Math.max(0, 50 - (Date.now() - start)),
				});
			}, delay);
		};
		globalThis.cancelIdleCallback = (id) => {
			clearTimeout(id);
		};
	}

	const extId = window.__HOST_EXTENSION_ID__ || "unknown";
	const rawManifest =
		window.__HOST_MANIFEST__ && typeof window.__HOST_MANIFEST__ === "object"
			? window.__HOST_MANIFEST__
			: {};

	const pendingCallbacks = new Map();
	let requestCounter = 0;

	const hasHostBridge =
		typeof window.webkit !== "undefined" &&
		window.webkit?.messageHandlers?.hostBridge != null;

	function cloneValue(value) {
		if (typeof structuredClone === "function") {
			try {
				return structuredClone(value);
			} catch {
				// Fall through to JSON clone
			}
		}
		try {
			return JSON.parse(JSON.stringify(value));
		} catch {
			return value;
		}
	}

	function createEvent() {
		const listeners = new Set();
		return {
			listeners,
			addListener(fn) {
				if (typeof fn === "function") {
					listeners.add(fn);
				}
			},
			removeListener(fn) {
				listeners.delete(fn);
			},
			hasListener(fn) {
				return listeners.has(fn);
			},
			hasListeners() {
				return listeners.size > 0;
			},
			dispatch(...args) {
				for (const listener of listeners) {
					try {
						listener(...args);
					} catch (err) {
						console.error("[Wirt:Shim] event listener error:", err);
					}
				}
			},
		};
	}

	function withOptionalCallback(promise, cb, fallback) {
		if (typeof cb === "function") {
			promise.then((res) => cb(res)).catch(() => cb(fallback));
		}
		return promise;
	}

	function stub(value) {
		return (...args) => {
			const last = args[args.length - 1];
			const cb = typeof last === "function" ? last : undefined;
			const resolved = typeof value === "function" ? value() : value;
			return withOptionalCallback(
				Promise.resolve(resolved),
				cb,
				resolved,
			);
		};
	}

	function createSetting(defaultValue) {
		let value = defaultValue;
		return {
			get: (_details, cb) => {
				const callback = typeof _details === "function" ? _details : cb;
				const res = {
					value,
					levelOfControl: "controllable_by_this_extension",
				};
				return withOptionalCallback(
					Promise.resolve(res),
					callback,
					res,
				);
			},
			set: (details, cb) => {
				if (details && "value" in details) {
					value = details.value;
				}
				return withOptionalCallback(Promise.resolve(), cb, undefined);
			},
			clear: (_details, cb) => {
				const callback = typeof _details === "function" ? _details : cb;
				value = defaultValue;
				return withOptionalCallback(
					Promise.resolve(),
					callback,
					undefined,
				);
			},
			onChange: createEvent(),
		};
	}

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
	const areaStorageEvents = {
		local: createEvent(),
		sync: createEvent(),
		session: createEvent(),
		managed: createEvent(),
	};
	const actionState = {
		badgeText: "",
		badgeBackgroundColor: "#0071e3",
		badgeTextColor: "#ffffff",
		title:
			rawManifest.action?.default_title ||
			rawManifest.browser_action?.default_title ||
			rawManifest.name ||
			"",
		popup:
			rawManifest.action?.default_popup ||
			rawManifest.browser_action?.default_popup ||
			"",
		enabled: true,
	};
	const activeAlarms = new Map();
	const alarmTimers = new Map();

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
			onMessage: createEvent(),
			onDisconnect: createEvent(),
			postMessage(msg) {
				enqueue("runtime.portPostMessage", { portId, message: msg });
			},
			disconnect() {
				activePorts.delete(portId);
				enqueue("runtime.portDisconnect", { portId });
			},
			_enqueue: enqueue,
		};
	}

	window.__wirtDispatchPortConnect = (envelope) => {
		const { portId, name, sender } = envelope;
		const port = createPort(portId, name, sender);
		activePorts.set(portId, port);
		shim.runtime.onConnect.dispatch(port);
	};

	window.__wirtDispatchPortMessage = (envelope) => {
		const port = activePorts.get(envelope.portId);
		if (port) {
			port.onMessage.dispatch(envelope.message, port);
		}
	};

	window.__wirtDispatchPortDisconnect = (envelope) => {
		const port = activePorts.get(envelope.portId);
		if (!port) return;
		activePorts.delete(envelope.portId);
		port.onDisconnect.dispatch(port);
	};

	window.__wirtDispatchRuntimeInstalled = (details) => {
		shim.runtime.onInstalled.dispatch(details || { reason: "install" });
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
		const changes = envelope?.changes || {};
		const areaName = envelope?.areaName || "local";
		shim.storage.onChanged.dispatch(changes, areaName);
		areaStorageEvents[areaName]?.dispatch(changes);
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
				if (listener(message, sender, sendResponse) === true) {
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
		const isManaged = area === "managed";
		const noopWrite = stub(undefined);
		return {
			get(keys, cb) {
				const promise = callHostBridge("storage.get", {
					area,
					keys: keys ?? null,
				});
				return withOptionalCallback(promise, cb, {});
			},
			set: isManaged
				? noopWrite
				: (items, cb) =>
						withOptionalCallback(
							callHostBridge("storage.set", {
								area,
								items: items ?? {},
							}).then(() => undefined),
							cb,
							undefined,
						),
			remove: isManaged
				? noopWrite
				: (keys, cb) =>
						withOptionalCallback(
							callHostBridge("storage.remove", {
								area,
								keys: Array.isArray(keys) ? keys : [keys],
							}).then(() => undefined),
							cb,
							undefined,
						),
			clear: isManaged
				? noopWrite
				: (cb) =>
						withOptionalCallback(
							callHostBridge("storage.clear", { area }).then(
								() => undefined,
							),
							cb,
							undefined,
						),
			getBytesInUse(keys, cb) {
				const callback = typeof keys === "function" ? keys : cb;
				const targetKeys = typeof keys === "function" ? null : keys;
				const promise = callHostBridge("storage.getBytesInUse", {
					area,
					keys: targetKeys ?? null,
				}).then((res) => (typeof res === "number" ? res : 0));
				return withOptionalCallback(promise, callback, 0);
			},
			getKeys(cb) {
				const promise = callHostBridge("storage.get", {
					area,
					keys: null,
				}).then((res) =>
					res && typeof res === "object" ? Object.keys(res) : [],
				);
				return withOptionalCallback(promise, cb, []);
			},
			setAccessLevel: stub(undefined),
			onChanged: areaStorageEvents[area],
		};
	}

	const getURL = (path) => {
		const encodedId = encodeURIComponent(extId);
		return `ext-bg://${encodedId}/${(path || "").replace(/^\//, "")}`;
	};

	const actionApi = {
		setBadgeText: (details, cb) => {
			if (details && typeof details.text === "string") {
				actionState.badgeText = details.text;
			}
			return withOptionalCallback(
				callHostBridge("action.setBadgeText", {
					text: details?.text ?? "",
				}).then(() => undefined),
				cb,
				undefined,
			);
		},
		getBadgeText: (_details, cb) =>
			withOptionalCallback(
				Promise.resolve(actionState.badgeText),
				cb,
				"",
			),
		setBadgeBackgroundColor: (details, cb) => {
			if (details && details.color != null) {
				actionState.badgeBackgroundColor = details.color;
			}
			return withOptionalCallback(
				callHostBridge("action.setBadgeBackgroundColor", {
					color: details?.color ?? "#0071e3",
				}).then(() => undefined),
				cb,
				undefined,
			);
		},
		getBadgeBackgroundColor: (_details, cb) =>
			withOptionalCallback(
				Promise.resolve(actionState.badgeBackgroundColor),
				cb,
				"#0071e3",
			),
		setBadgeTextColor: (details, cb) => {
			if (details && details.color != null) {
				actionState.badgeTextColor = details.color;
			}
			return withOptionalCallback(
				callHostBridge("action.setBadgeTextColor", {
					color: details?.color ?? "#ffffff",
				}).then(() => undefined),
				cb,
				undefined,
			);
		},
		getBadgeTextColor: (_details, cb) =>
			withOptionalCallback(
				Promise.resolve(actionState.badgeTextColor),
				cb,
				"#ffffff",
			),
		setTitle: (details, cb) => {
			if (details && typeof details.title === "string") {
				actionState.title = details.title;
			}
			return withOptionalCallback(
				callHostBridge("action.setTitle", {
					title: details?.title ?? "",
				}).then(() => undefined),
				cb,
				undefined,
			);
		},
		getTitle: (_details, cb) =>
			withOptionalCallback(Promise.resolve(actionState.title), cb, ""),
		setIcon: (details, cb) =>
			withOptionalCallback(
				callHostBridge("action.setIcon", {
					path: details?.path ?? null,
				}).then(() => undefined),
				cb,
				undefined,
			),
		setPopup: (details, cb) => {
			if (details && typeof details.popup === "string") {
				actionState.popup = details.popup;
			}
			return withOptionalCallback(
				callHostBridge("action.setPopup", {
					popup: details?.popup ?? "",
				}).then(() => undefined),
				cb,
				undefined,
			);
		},
		getPopup: (_details, cb) =>
			withOptionalCallback(Promise.resolve(actionState.popup), cb, ""),
		enable: (_tabId, cb) => {
			actionState.enabled = true;
			return withOptionalCallback(
				callHostBridge("action.enable", {}).then(() => undefined),
				cb,
				undefined,
			);
		},
		disable: (_tabId, cb) => {
			actionState.enabled = false;
			return withOptionalCallback(
				callHostBridge("action.disable", {}).then(() => undefined),
				cb,
				undefined,
			);
		},
		isEnabled: (_details, cb) =>
			withOptionalCallback(
				Promise.resolve(actionState.enabled),
				cb,
				true,
			),
		show: stub(undefined),
		hide: stub(undefined),
		openPopup: stub(undefined),
		onClicked: createEvent(),
	};

	const alarmsOnAlarm = createEvent();

	function clearAlarmByName(name) {
		const timer = alarmTimers.get(name);
		if (timer != null) {
			clearTimeout(timer);
			alarmTimers.delete(name);
		}
		return activeAlarms.delete(name);
	}

	function scheduleAlarm(name, info) {
		clearAlarmByName(name);
		const now = Date.now();
		let scheduledTime = now;
		if (typeof info?.when === "number") {
			scheduledTime = info.when;
		} else if (typeof info?.delayInMinutes === "number") {
			scheduledTime = now + info.delayInMinutes * 60000;
		} else if (typeof info?.periodInMinutes === "number") {
			scheduledTime = now + info.periodInMinutes * 60000;
		}
		const alarm = {
			name,
			scheduledTime,
			periodInMinutes:
				typeof info?.periodInMinutes === "number"
					? info.periodInMinutes
					: undefined,
		};
		activeAlarms.set(name, alarm);
		const timer = setTimeout(
			() => {
				alarmTimers.delete(name);
				if (
					typeof alarm.periodInMinutes === "number" &&
					alarm.periodInMinutes > 0
				) {
					scheduleAlarm(name, {
						periodInMinutes: alarm.periodInMinutes,
					});
				} else {
					activeAlarms.delete(name);
				}
				alarmsOnAlarm.dispatch(cloneValue(alarm));
			},
			Math.max(0, scheduledTime - now),
		);
		alarmTimers.set(name, timer);
	}

	const menusApi = {
		create: () => "",
		update: stub(undefined),
		remove: stub(undefined),
		removeAll: stub(undefined),
		refresh: stub(undefined),
		onClicked: createEvent(),
		onShown: createEvent(),
		onHidden: createEvent(),
	};

	const manifestList = (key) =>
		Array.isArray(rawManifest[key]) ? [...rawManifest[key]] : [];

	const shim = {
		runtime: {
			id: extId,
			lastError: undefined,
			PlatformOs: {
				MAC: "mac",
				WIN: "win",
				ANDROID: "android",
				CROS: "cros",
				LINUX: "linux",
				OPENBSD: "openbsd",
			},
			PlatformArch: {
				ARM: "arm",
				ARM64: "arm64",
				X86_32: "x86-32",
				X86_64: "x86-64",
			},
			OnInstalledReason: {
				INSTALL: "install",
				UPDATE: "update",
				CHROME_UPDATE: "chrome_update",
				SHARED_MODULE_UPDATE: "shared_module_update",
			},
			RequestUpdateCheckStatus: {
				THROTTLED: "throttled",
				NO_UPDATE: "no_update",
				UPDATE_AVAILABLE: "update_available",
			},
			getFrameId: () => 0,
			getManifest: () => cloneValue(rawManifest),
			getURL,
			getPlatformInfo: stub({
				os: "mac",
				arch: "arm64",
				nacl_arch: "arm",
			}),
			getBrowserInfo: stub({
				name: "Safari",
				vendor: "Apple",
				version: "18.0",
				buildID: "",
			}),
			getBackgroundPage: stub(null),
			getPackageDirectoryEntry: stub(undefined),
			getContexts: stub([]),
			requestUpdateCheck: stub(["no_update", {}]),
			setUninstallURL: stub(undefined),
			reload: () => {
				void callHostBridge("runtime.reload", {}).catch(() => {});
			},
			sendMessage: (targetExtId, message, options, responseCallback) => {
				const hasTarget = typeof targetExtId === "string";
				const msg = hasTarget ? message : targetExtId;
				const cb = hasTarget ? responseCallback : message;
				return withOptionalCallback(
					callHostBridge("runtime.sendMessage", { payload: msg }),
					cb,
					null,
				);
			},
			sendNativeMessage: stub(undefined),
			connect: (extensionId, connectInfo) => {
				const targetId =
					typeof extensionId === "string" ? extensionId : extId;
				const info =
					typeof extensionId === "object" && extensionId !== null
						? extensionId
						: connectInfo;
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
			connectNative: (name) =>
				createPort(
					`${extId}_native_${Date.now()}_${++requestCounter}`,
					name,
					{ id: extId },
				),
			openOptionsPage: (cb) =>
				withOptionalCallback(
					callHostBridge("runtime.openOptionsPage", {}).then(
						() => undefined,
					),
					cb,
					undefined,
				),
			onMessage: createEvent(),
			onMessageExternal: createEvent(),
			onConnect: createEvent(),
			onConnectExternal: createEvent(),
			onInstalled: createEvent(),
			onStartup: createEvent(),
			onSuspend: createEvent(),
			onSuspendCanceled: createEvent(),
			onUpdateAvailable: createEvent(),
			onRestartRequired: createEvent(),
			onUserScriptConnect: createEvent(),
			onUserScriptMessage: createEvent(),
		},
		storage: {
			local: makeStorageArea("local"),
			sync: makeStorageArea("sync"),
			session: makeStorageArea("session"),
			managed: makeStorageArea("managed"),
			onChanged: createEvent(),
		},
		action: actionApi,
		browserAction: actionApi,
		pageAction: actionApi,
		tabs: {
			TAB_ID_NONE: -1,
			query: (queryInfo, cb) => {
				const info = typeof queryInfo === "function" ? {} : queryInfo;
				const callback = typeof queryInfo === "function" ? queryInfo : cb;
				return withOptionalCallback(
					callHostBridge("tabs.query", {
						queryInfo: info ?? {},
					}).catch(() => []),
					callback,
					[],
				);
			},
			get: (tabId, cb) =>
				withOptionalCallback(
					callHostBridge("tabs.get", { tabId }).catch(() => undefined),
					cb,
					undefined,
				),
			getCurrent: (cb) =>
				withOptionalCallback(
					callHostBridge("tabs.getCurrent", {}).catch(() => undefined),
					cb,
					undefined,
				),
			create: stub(undefined),
			duplicate: stub(undefined),
			update: stub(undefined),
			move: stub(undefined),
			reload: stub(undefined),
			remove: stub(undefined),
			highlight: stub(undefined),
			group: stub(-1),
			ungroup: stub(undefined),
			discard: stub(undefined),
			sendMessage: stub(undefined),
			sendRequest: stub(undefined),
			connect: (_tabId, info) =>
				createPort(
					`${extId}_tab_${Date.now()}_${++requestCounter}`,
					info?.name || "",
					{ id: extId },
				),
			executeScript: stub([]),
			insertCSS: stub(undefined),
			removeCSS: stub(undefined),
			captureVisibleTab: stub(""),
			detectLanguage: stub(""),
			getZoom: stub(1),
			setZoom: stub(undefined),
			getZoomSettings: stub({ mode: "automatic", scope: "per-origin" }),
			setZoomSettings: stub(undefined),
			goForward: stub(undefined),
			goBack: stub(undefined),
			onCreated: createEvent(),
			onUpdated: createEvent(),
			onMoved: createEvent(),
			onSelectionChanged: createEvent(),
			onActiveChanged: createEvent(),
			onActivated: createEvent(),
			onHighlightChanged: createEvent(),
			onHighlighted: createEvent(),
			onDetached: createEvent(),
			onAttached: createEvent(),
			onRemoved: createEvent(),
			onReplaced: createEvent(),
			onZoomChange: createEvent(),
		},
		windows: {
			WINDOW_ID_NONE: -1,
			WINDOW_ID_CURRENT: -2,
			get: stub(undefined),
			getAll: stub([]),
			getCurrent: stub(undefined),
			getLastFocused: stub(undefined),
			create: stub(undefined),
			update: stub(undefined),
			remove: stub(undefined),
			onCreated: createEvent(),
			onRemoved: createEvent(),
			onFocusChanged: createEvent(),
			onBoundsChanged: createEvent(),
		},
		extension: {
			getURL,
			getBackgroundPage: () => null,
			getViews: () => [],
			inIncognitoContext: false,
			lastError: undefined,
			isAllowedIncognitoAccess: stub(false),
			isAllowedFileSchemeAccess: stub(false),
			sendRequest: stub(undefined),
			onRequest: createEvent(),
			onRequestExternal: createEvent(),
		},
		i18n: {
			getMessage: (messageName, substitutions) => {
				if (!messageName) return "";
				const messages = window.__HOST_I18N_MESSAGES__ || {};
				const key = String(messageName).toLowerCase();
				let msg = messages[key];
				if (typeof msg !== "string") {
					if (key === "@@extension_id") return extId;
					if (key === "@@ui_locale") return navigator.language || "en";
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
			getAcceptLanguages: stub(() =>
				Array.from(navigator.languages || ["en"]),
			),
			detectLanguage: stub({ isReliable: false, languages: [] }),
		},
		permissions: {
			getAll: stub(() => ({
				permissions: manifestList("permissions"),
				origins: manifestList("host_permissions"),
			})),
			contains: (perms, cb) => {
				const grantedPerms = new Set(manifestList("permissions"));
				const grantedOrigins = new Set(manifestList("host_permissions"));
				const hasPerms =
					!Array.isArray(perms?.permissions) ||
					perms.permissions.every((p) => grantedPerms.has(p));
				const hasOrigins =
					!Array.isArray(perms?.origins) ||
					perms.origins.every((o) => grantedOrigins.has(o));
				return withOptionalCallback(
					Promise.resolve(hasPerms && hasOrigins),
					cb,
					false,
				);
			},
			request: stub(false),
			remove: stub(false),
			onAdded: createEvent(),
			onRemoved: createEvent(),
		},
		alarms: {
			create: (nameOrInfo, alarmInfo) => {
				if (typeof nameOrInfo === "string") {
					scheduleAlarm(nameOrInfo, alarmInfo);
				} else {
					scheduleAlarm("", nameOrInfo);
				}
			},
			get: (nameOrCb, cb) => {
				const name = typeof nameOrCb === "string" ? nameOrCb : "";
				const callback = typeof nameOrCb === "function" ? nameOrCb : cb;
				const alarm = activeAlarms.get(name);
				return withOptionalCallback(
					Promise.resolve(alarm ? cloneValue(alarm) : undefined),
					callback,
					undefined,
				);
			},
			getAll: stub(() => Array.from(activeAlarms.values()).map(cloneValue)),
			clear: (nameOrCb, cb) => {
				const name = typeof nameOrCb === "string" ? nameOrCb : "";
				const callback = typeof nameOrCb === "function" ? nameOrCb : cb;
				return withOptionalCallback(
					Promise.resolve(clearAlarmByName(name)),
					callback,
					false,
				);
			},
			clearAll: (cb) => {
				for (const name of Array.from(activeAlarms.keys())) {
					clearAlarmByName(name);
				}
				return withOptionalCallback(Promise.resolve(true), cb, true);
			},
			onAlarm: alarmsOnAlarm,
		},
		webRequest: {
			MAX_HANDLER_BEHAVIOR_CHANGED_CALLS_PER_10_MINUTES: 20,
			handlerBehaviorChanged: stub(undefined),
			filterResponseData: () => null,
			onBeforeRequest: createEvent(),
			onBeforeSendHeaders: createEvent(),
			onSendHeaders: createEvent(),
			onHeadersReceived: createEvent(),
			onAuthRequired: createEvent(),
			onBeforeRedirect: createEvent(),
			onResponseStarted: createEvent(),
			onCompleted: createEvent(),
			onErrorOccurred: createEvent(),
		},
		webNavigation: {
			getFrame: stub(null),
			getAllFrames: stub([]),
			onBeforeNavigate: createEvent(),
			onCommitted: createEvent(),
			onDOMContentLoaded: createEvent(),
			onCompleted: createEvent(),
			onErrorOccurred: createEvent(),
			onCreatedNavigationTarget: createEvent(),
			onReferenceFragmentUpdated: createEvent(),
			onTabReplaced: createEvent(),
			onHistoryStateUpdated: createEvent(),
		},
		declarativeNetRequest: {
			MAX_NUMBER_OF_DYNAMIC_AND_SESSION_RULES: 5000,
			MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
			MAX_NUMBER_OF_SESSION_RULES: 5000,
			MAX_NUMBER_OF_ENABLED_STATIC_RULESETS: 50,
			MAX_NUMBER_OF_STATIC_RULESETS: 100,
			MAX_NUMBER_OF_REGEX_RULES: 1000,
			MAX_GETMATCHEDRULES_CALLS_PER_INTERVAL: 20,
			GETMATCHEDRULES_QUOTA_INTERVAL: 10,
			GUARANTEED_MINIMUM_STATIC_RULES: 30000,
			updateDynamicRules: stub(undefined),
			getDynamicRules: stub([]),
			updateSessionRules: stub(undefined),
			getSessionRules: stub([]),
			updateEnabledRulesets: stub(undefined),
			getEnabledRulesets: stub([]),
			updateStaticRules: stub(undefined),
			getDisabledRuleIds: stub([]),
			getAvailableStaticRuleCount: stub(30000),
			getMatchedRules: stub({ rulesMatchedInfo: [] }),
			setExtensionActionOptions: stub(undefined),
			isRegexSupported: stub({ isSupported: true }),
			testMatchOutcome: stub({ matchedRules: [] }),
			onRuleMatchedDebug: createEvent(),
		},
		scripting: {
			executeScript: stub([]),
			insertCSS: stub(undefined),
			removeCSS: stub(undefined),
			registerContentScripts: stub(undefined),
			unregisterContentScripts: stub(undefined),
			getRegisteredContentScripts: stub([]),
			updateContentScripts: stub(undefined),
		},
		contentScripts: {
			register: stub({ unregister: stub(undefined) }),
		},
		userScripts: {
			register: stub(undefined),
			configureWorld: stub(undefined),
			getScripts: stub([]),
			unregister: stub(undefined),
			update: stub(undefined),
		},
		privacy: {
			network: {
				networkPredictionEnabled: createSetting(false),
				webRTCIPHandlingPolicy: createSetting("default"),
				peerConnectionEnabled: createSetting(true),
			},
			services: {
				autofillEnabled: createSetting(true),
				passwordSavingEnabled: createSetting(true),
				safeBrowsingEnabled: createSetting(true),
				searchSuggestEnabled: createSetting(true),
			},
			websites: {
				hyperlinkAuditingEnabled: createSetting(false),
				thirdPartyCookiesAllowed: createSetting(true),
				prefetchEnabled: createSetting(false),
				doNotTrackEnabled: createSetting(false),
				referrersEnabled: createSetting(true),
			},
		},
		browserSettings: {
			cacheEnabled: createSetting(true),
			hyperlinkAuditingEnabled: createSetting(false),
			imageAnimationBehavior: createSetting("normal"),
			newTabPosition: createSetting("afterCurrent"),
			openBookmarksInNewTabs: createSetting(false),
			overrideDocumentColors: createSetting("never"),
			useDocumentColors: createSetting(true),
			webNotificationsDisabled: createSetting(false),
		},
		contextMenus: menusApi,
		menus: menusApi,
		commands: {
			getAll: stub([]),
			onCommand: createEvent(),
		},
		notifications: {
			create: (idOrOpts, optsOrCb, cb) => {
				const id = typeof idOrOpts === "string" ? idOrOpts : "";
				const callback = typeof optsOrCb === "function" ? optsOrCb : cb;
				return withOptionalCallback(Promise.resolve(id), callback, "");
			},
			update: stub(false),
			clear: stub(false),
			getAll: stub({}),
			onClicked: createEvent(),
			onClosed: createEvent(),
			onButtonClicked: createEvent(),
		},
		cookies: {
			get: stub(null),
			getAll: stub([]),
			set: stub(null),
			remove: stub(null),
			getAllCookieStores: stub([]),
			onChanged: createEvent(),
		},
		idle: {
			queryState: stub("active"),
			setDetectionInterval: () => {},
			onStateChanged: createEvent(),
		},
		management: {
			getSelf: stub(() => ({
				id: extId,
				name: rawManifest.name || extId,
				version: rawManifest.version || "0.0.0",
				description: rawManifest.description || "",
				enabled: true,
				type: "extension",
				permissions: manifestList("permissions"),
				hostPermissions: manifestList("host_permissions"),
			})),
			getAll: stub([]),
			get: stub(undefined),
			onInstalled: createEvent(),
			onUninstalled: createEvent(),
			onEnabled: createEvent(),
			onDisabled: createEvent(),
		},
		history: {
			search: stub([]),
			getVisits: stub([]),
			addUrl: stub(undefined),
			deleteUrl: stub(undefined),
			deleteRange: stub(undefined),
			deleteAll: stub(undefined),
			onVisited: createEvent(),
			onVisitRemoved: createEvent(),
		},
		bookmarks: {
			get: stub([]),
			getChildren: stub([]),
			getRecent: stub([]),
			getTree: stub([]),
			getSubTree: stub([]),
			search: stub([]),
			create: stub(undefined),
			move: stub(undefined),
			update: stub(undefined),
			remove: stub(undefined),
			removeTree: stub(undefined),
			onCreated: createEvent(),
			onRemoved: createEvent(),
			onChanged: createEvent(),
			onMoved: createEvent(),
		},
		downloads: {
			download: stub(0),
			search: stub([]),
			pause: stub(undefined),
			resume: stub(undefined),
			cancel: stub(undefined),
			erase: stub([]),
			removeFile: stub(undefined),
			onCreated: createEvent(),
			onChanged: createEvent(),
			onErased: createEvent(),
		},
		browsingData: {
			remove: stub(undefined),
			removeCache: stub(undefined),
			removeCookies: stub(undefined),
			removeHistory: stub(undefined),
			removeLocalStorage: stub(undefined),
			settings: stub({ options: {}, dataToRemove: {}, dataRemovalPermitted: {} }),
		},
		sessions: {
			getRecentlyClosed: stub([]),
			getDevices: stub([]),
			restore: stub(undefined),
			onChanged: createEvent(),
		},
		topSites: {
			get: stub([]),
		},
		sidebarAction: {
			open: stub(undefined),
			close: stub(undefined),
			toggle: stub(undefined),
			setPanel: stub(undefined),
			getPanel: stub(""),
			setTitle: stub(undefined),
			getTitle: stub(""),
			setIcon: stub(undefined),
			isOpen: stub(false),
		},
		sidePanel: {
			open: stub(undefined),
			setOptions: stub(undefined),
			getOptions: stub({}),
			setPanelBehavior: stub(undefined),
			getPanelBehavior: stub({}),
		},
		offscreen: {
			createDocument: stub(undefined),
			closeDocument: stub(undefined),
			hasDocument: stub(false),
		},
		theme: {
			getCurrent: stub({}),
			update: stub(undefined),
			reset: stub(undefined),
			onUpdated: createEvent(),
		},
		dns: {
			resolve: stub({ addresses: [] }),
		},
		proxy: {
			settings: createSetting({ value: { mode: "system" } }),
			onRequest: createEvent(),
			onError: createEvent(),
		},
		search: {
			get: stub([]),
			query: stub(undefined),
		},
		find: {
			find: stub({ count: 0 }),
			highlightResults: () => {},
			removeHighlighting: () => {},
		},
		fontSettings: {
			getFont: stub({ fontId: "" }),
			setFont: stub(undefined),
			getFontList: stub([]),
			getDefaultFontSize: stub({ pixelSize: 16 }),
			setDefaultFontSize: stub(undefined),
			onFontChanged: createEvent(),
		},
		identity: {
			getRedirectURL: () => "",
			getAuthToken: stub(undefined),
			launchWebAuthFlow: stub(undefined),
			onSignInChanged: createEvent(),
		},
		omnibox: {
			setDefaultSuggestion: () => {},
			onInputStarted: createEvent(),
			onInputChanged: createEvent(),
			onInputEntered: createEvent(),
			onInputCancelled: createEvent(),
		},
	};

	window.chrome = shim;
	window.browser = shim;
})();
