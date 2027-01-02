import type {
	NativeGenericReply,
	PortEvent,
	StorageChangeEvent,
} from "@/types/extension";

export type StorageAreaName = "local" | "sync" | "session" | "managed";

export interface EventShim<TArgs extends readonly unknown[] = readonly unknown[]> {
	readonly addListener: (fn: (...args: TArgs) => void) => void;
	readonly removeListener: (fn: (...args: TArgs) => void) => void;
	readonly hasListener: (fn: (...args: TArgs) => void) => boolean;
	readonly hasListeners: () => boolean;
}

export interface StorageAreaShim {
	readonly get: (
		keys?: unknown,
		cb?: (res: Record<string, unknown>) => void,
	) => Promise<Record<string, unknown>>;
	readonly set: (
		items: Record<string, unknown>,
		cb?: () => void,
	) => Promise<void>;
	readonly remove: (
		keys: readonly string[] | string,
		cb?: () => void,
	) => Promise<void>;
	readonly clear: (cb?: () => void) => Promise<void>;
	readonly getBytesInUse: (
		keys?: unknown,
		cb?: (bytes: number) => void,
	) => Promise<number>;
	readonly getKeys: (cb?: (keys: string[]) => void) => Promise<string[]>;
	readonly setAccessLevel: (
		accessOptions: unknown,
		cb?: () => void,
	) => Promise<void>;
	readonly onChanged: EventShim<
		readonly [
			changes: Record<
				string,
				{ readonly oldValue?: unknown; readonly newValue?: unknown }
			>,
		]
	>;
}

export interface RuntimePortShim {
	readonly name: string;
	readonly onMessage: EventShim<readonly [msg: unknown]>;
	readonly onDisconnect: EventShim<readonly []>;
	readonly postMessage: (msg: unknown) => void;
	readonly disconnect: () => void;
}

export type StorageChangedListener = (
	changes: Record<
		string,
		{ readonly oldValue?: unknown; readonly newValue?: unknown }
	>,
	areaName: string,
) => void;

export interface ScopedShim {
	readonly runtime: {
		readonly id: string;
		readonly lastError: undefined;
		readonly getManifest: () => Record<string, unknown>;
		readonly getURL: (path: string) => string;
		readonly getPlatformInfo: (
			cb?: (info: {
				readonly os: string;
				readonly arch: string;
				readonly nacl_arch: string;
			}) => void,
		) => Promise<{
			readonly os: string;
			readonly arch: string;
			readonly nacl_arch: string;
		}>;
		readonly getBrowserInfo: (
			cb?: (info: {
				readonly name: string;
				readonly vendor: string;
				readonly version: string;
				readonly buildID: string;
			}) => void,
		) => Promise<{
			readonly name: string;
			readonly vendor: string;
			readonly version: string;
			readonly buildID: string;
		}>;
		readonly getContexts: (
			filter?: unknown,
			cb?: (contexts: unknown[]) => void,
		) => Promise<unknown[]>;
		readonly requestUpdateCheck: (
			cb?: (result: [string, Record<string, unknown>]) => void,
		) => Promise<[string, Record<string, unknown>]>;
		readonly setUninstallURL: (
			url: string,
			cb?: () => void,
		) => Promise<void>;
		readonly reload: () => void;
		readonly openOptionsPage: (cb?: () => void) => Promise<void>;
		readonly sendMessage: (
			payload: unknown,
			callback?: (res: NativeGenericReply) => void,
		) => Promise<NativeGenericReply>;
		readonly connect: (
			extensionIdOrInfo?: string | { readonly name?: string },
			connectInfo?: { readonly name?: string },
		) => RuntimePortShim;
		readonly onConnect: EventShim<readonly [port: RuntimePortShim]>;
		readonly onConnectExternal: EventShim<
			readonly [port: RuntimePortShim]
		>;
		readonly onMessage: EventShim<readonly unknown[]>;
		readonly onMessageExternal: EventShim<readonly unknown[]>;
		readonly onInstalled: EventShim<readonly unknown[]>;
		readonly onStartup: EventShim<readonly []>;
	};
	readonly storage: {
		readonly local: StorageAreaShim;
		readonly sync: StorageAreaShim;
		readonly session: StorageAreaShim;
		readonly managed: StorageAreaShim;
		readonly onChanged: EventShim<
			readonly [
				changes: Record<
					string,
					{ readonly oldValue?: unknown; readonly newValue?: unknown }
				>,
				areaName: string,
			]
		>;
	};
	readonly i18n: {
		readonly getMessage: (
			messageName: string,
			substitutions?: unknown,
		) => string;
		readonly getUILanguage: () => string;
		readonly getAcceptLanguages: (
			callback?: (languages: string[]) => void,
		) => Promise<string[]>;
		readonly detectLanguage: (
			text: string,
			callback?: (result: {
				readonly isReliable: boolean;
				readonly languages: unknown[];
			}) => void,
		) => Promise<{
			readonly isReliable: boolean;
			readonly languages: unknown[];
		}>;
	};
	readonly extension: {
		readonly getURL: (path: string) => string;
		readonly inIncognitoContext: boolean;
	};
}

function cloneValue<T>(value: T): T {
	if (typeof structuredClone === "function") {
		try {
			return structuredClone(value);
		} catch {
			// Fall through to JSON clone
		}
	}
	try {
		return JSON.parse(JSON.stringify(value)) as T;
	} catch {
		return value;
	}
}

function withOptionalCallback<T>(
	promise: Promise<T>,
	cb: ((res: T) => void) | undefined,
	fallback: T,
): Promise<T> {
	if (typeof cb === "function") {
		promise.then((res) => cb(res)).catch(() => cb(fallback));
	}
	return promise;
}

function createNoopEvent<
	TArgs extends readonly unknown[] = readonly unknown[],
>(): EventShim<TArgs> {
	const listeners = new Set<(...args: TArgs) => void>();
	return {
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
	};
}

export function createShim(
	extensionId: string,
	manifest: Record<string, unknown> = {},
	messages: Record<string, string> = {},
): ScopedShim {
	const storageListeners = new Set<StorageChangedListener>();
	const areaListeners: Record<
		StorageAreaName,
		Set<
			(
				changes: Record<
					string,
					{ readonly oldValue?: unknown; readonly newValue?: unknown }
				>,
			) => void
		>
	> = {
		local: new Set(),
		sync: new Set(),
		session: new Set(),
		managed: new Set(),
	};
	let pollTimer: ReturnType<typeof setInterval> | null = null;
	let lastRevision: number | undefined = undefined;
	let isPolling = false;

	const hasAnyStorageListener = () =>
		storageListeners.size > 0 ||
		areaListeners.local.size > 0 ||
		areaListeners.sync.size > 0 ||
		areaListeners.session.size > 0 ||
		areaListeners.managed.size > 0;

	const pollStorageChanges = async () => {
		if (isPolling || !hasAnyStorageListener()) {
			return;
		}
		isPolling = true;
		try {
			const res = await safeSendMessage<NativeGenericReply>({
				type: "STORAGE_GET_CHANGES",
				extensionId,
				sinceRevision: lastRevision,
			});
			if (typeof res.revision === "number") {
				lastRevision = res.revision;
			}
			if (Array.isArray(res.events) && res.events.length > 0) {
				for (const event of res.events as readonly StorageChangeEvent[]) {
					const area = (event.areaName || "local") as StorageAreaName;
					for (const listener of storageListeners) {
						try {
							listener(event.changes, area);
						} catch (err) {
							logError(
								`[Hosted:${extensionId}] storage.onChanged listener error:`,
								err instanceof Error ? err.message : String(err),
							);
						}
					}
					const scopedSet = areaListeners[area];
					if (scopedSet) {
						for (const listener of scopedSet) {
							try {
								listener(event.changes);
							} catch (err) {
								logError(
									`[Hosted:${extensionId}] storage.${area}.onChanged listener error:`,
									err instanceof Error
										? err.message
										: String(err),
								);
							}
						}
					}
				}
			}
		} finally {
			isPolling = false;
		}
	};

	const startStoragePolling = () => {
		if (pollTimer !== null) {
			return;
		}
		void pollStorageChanges();
		pollTimer = setInterval(() => {
			void pollStorageChanges();
		}, 500);
	};

	const stopStoragePolling = () => {
		if (pollTimer !== null) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	};

	const getURL = (path: string) =>
		`ext-res://${extensionId}/${(path || "").replace(/^\//, "")}`;

	function makeStorageArea(area: StorageAreaName): StorageAreaShim {
		const scoped = areaListeners[area];
		return {
			get: (keys, cb) => {
				const promise = safeSendMessage<Record<string, unknown>>({
					type: "STORAGE_GET",
					extensionId,
					area,
					keys,
				}).then(
					(res) =>
						(res as { data?: Record<string, unknown> }).data ?? {},
				);
				return withOptionalCallback(promise, cb, {});
			},
			set: (items, cb) => {
				if (area === "managed") {
					return withOptionalCallback(
						Promise.resolve(),
						cb,
						undefined,
					);
				}
				const promise = safeSendMessage<{ readonly status: "success" }>(
					{ type: "STORAGE_SET", extensionId, area, items },
				).then(() => undefined);
				return withOptionalCallback(promise, cb, undefined);
			},
			remove: (keys, cb) => {
				if (area === "managed") {
					return withOptionalCallback(
						Promise.resolve(),
						cb,
						undefined,
					);
				}
				const keyList = Array.isArray(keys) ? keys : [keys];
				const promise = safeSendMessage<{ readonly status: "success" }>(
					{
						type: "STORAGE_REMOVE",
						extensionId,
						area,
						keys: keyList,
					},
				).then(() => undefined);
				return withOptionalCallback(promise, cb, undefined);
			},
			clear: (cb) => {
				if (area === "managed") {
					return withOptionalCallback(
						Promise.resolve(),
						cb,
						undefined,
					);
				}
				const promise = safeSendMessage<{ readonly status: "success" }>(
					{ type: "STORAGE_CLEAR", extensionId, area },
				).then(() => undefined);
				return withOptionalCallback(promise, cb, undefined);
			},
			getBytesInUse: (keys, cb) => {
				let targetKeys = keys;
				let callback = cb;
				if (typeof keys === "function") {
					callback = keys as (bytes: number) => void;
					targetKeys = null;
				}
				const promise = safeSendMessage<NativeGenericReply>({
					type: "STORAGE_GET_BYTES_IN_USE",
					extensionId,
					area,
					keys: targetKeys ?? null,
				}).then((res) => (typeof res.bytes === "number" ? res.bytes : 0));
				return withOptionalCallback(promise, callback, 0);
			},
			getKeys: (cb) => {
				const promise = safeSendMessage<Record<string, unknown>>({
					type: "STORAGE_GET",
					extensionId,
					area,
					keys: null,
				}).then((res) => {
					const data = (res as { data?: Record<string, unknown> })
						.data;
					return data && typeof data === "object"
						? Object.keys(data)
						: [];
				});
				return withOptionalCallback(promise, cb, []);
			},
			setAccessLevel: (_accessOptions, cb) => {
				return withOptionalCallback(Promise.resolve(), cb, undefined);
			},
			onChanged: {
				addListener(fn) {
					scoped.add(fn);
					startStoragePolling();
				},
				removeListener(fn) {
					scoped.delete(fn);
					if (!hasAnyStorageListener()) {
						stopStoragePolling();
					}
				},
				hasListener(fn) {
					return scoped.has(fn);
				},
				hasListeners() {
					return scoped.size > 0;
				},
			},
		};
	}

	return {
		runtime: {
			id: extensionId,
			lastError: undefined,
			getManifest: () => cloneValue(manifest),
			getURL,
			getPlatformInfo: (cb) => {
				const info = { os: "mac", arch: "arm64", nacl_arch: "arm" };
				return withOptionalCallback(Promise.resolve(info), cb, info);
			},
			getBrowserInfo: (cb) => {
				const info = {
					name: "Safari",
					vendor: "Apple",
					version: "18.0",
					buildID: "",
				};
				return withOptionalCallback(Promise.resolve(info), cb, info);
			},
			getContexts: (_filter, cb) => {
				return withOptionalCallback(Promise.resolve([]), cb, []);
			},
			requestUpdateCheck: (cb) => {
				const result: [string, Record<string, unknown>] = [
					"no_update",
					{},
				];
				return withOptionalCallback(
					Promise.resolve(result),
					cb,
					result,
				);
			},
			setUninstallURL: (_url, cb) => {
				return withOptionalCallback(Promise.resolve(), cb, undefined);
			},
			reload: () => {},
			openOptionsPage: (cb) => {
				const promise = safeSendMessage<NativeGenericReply>({
					type: "OPEN_HOST_APP",
				}).then(() => undefined);
				return withOptionalCallback(promise, cb, undefined);
			},
			sendMessage: (
				payload: unknown,
				callback?: (res: NativeGenericReply) => void,
			) => {
				logInfo(
					`[Hosted:${extensionId}] runtime.sendMessage called with:`,
					payload,
				);
				const promise = safeSendMessage<NativeGenericReply>({
					type: "RUNTIME_SEND_MESSAGE",
					extensionId,
					payload,
				});
				return withOptionalCallback(promise, callback, {});
			},
			connect: (extensionIdOrInfo, connectInfo) => {
				let targetId = extensionId;
				let info = connectInfo;
				if (
					typeof extensionIdOrInfo === "object" &&
					extensionIdOrInfo !== null
				) {
					info = extensionIdOrInfo;
				} else if (typeof extensionIdOrInfo === "string") {
					targetId = extensionIdOrInfo;
				}
				const portId = `port_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
				const messageListeners = new Set<(msg: unknown) => void>();
				const disconnectListeners = new Set<() => void>();
				let portQueue = Promise.resolve();
				let portPollTimer: ReturnType<typeof setInterval> | null = null;
				let lastSeq: number | undefined = undefined;
				let isPortPolling = false;
				let isClosed = false;

				const enqueue = (fn: () => Promise<unknown>) => {
					portQueue = portQueue
						.then(fn)
						.then(() => undefined)
						.catch(() => undefined);
				};

				const stopPortPolling = () => {
					if (portPollTimer !== null) {
						clearInterval(portPollTimer);
						portPollTimer = null;
					}
				};

				const pollPortEvents = async () => {
					if (
						isClosed ||
						isPortPolling ||
						(messageListeners.size === 0 &&
							disconnectListeners.size === 0)
					) {
						return;
					}
					isPortPolling = true;
					try {
						const res = await safeSendMessage<NativeGenericReply>({
							type: "RUNTIME_PORT_GET_EVENTS",
							extensionId: targetId,
							portId,
							sinceSeq: lastSeq,
						});
						if (typeof res.seq === "number") {
							lastSeq = res.seq;
						}
						if (Array.isArray(res.events)) {
							for (const event of res.events as readonly PortEvent[]) {
								if (event.type === "message") {
									for (const listener of messageListeners) {
										listener(event.message);
									}
								} else if (event.type === "disconnect") {
									isClosed = true;
									stopPortPolling();
									for (const listener of disconnectListeners) {
										listener();
									}
								}
							}
						}
					} finally {
						isPortPolling = false;
					}
				};

				const ensurePortPolling = () => {
					if (isClosed || portPollTimer !== null) {
						return;
					}
					void pollPortEvents();
					portPollTimer = setInterval(() => {
						void pollPortEvents();
					}, 300);
				};

				enqueue(() =>
					safeSendMessage<NativeGenericReply>({
						type: "RUNTIME_PORT_CONNECT",
						extensionId: targetId,
						portId,
						name: info?.name || "",
					}),
				);

				return {
					name: info?.name || "",
					onMessage: {
						addListener(fn) {
							messageListeners.add(fn);
							ensurePortPolling();
						},
						removeListener(fn) {
							messageListeners.delete(fn);
							if (
								messageListeners.size === 0 &&
								disconnectListeners.size === 0
							) {
								stopPortPolling();
							}
						},
						hasListener(fn) {
							return messageListeners.has(fn);
						},
						hasListeners() {
							return messageListeners.size > 0;
						},
					},
					onDisconnect: {
						addListener(fn) {
							disconnectListeners.add(fn);
							ensurePortPolling();
						},
						removeListener(fn) {
							disconnectListeners.delete(fn);
							if (
								messageListeners.size === 0 &&
								disconnectListeners.size === 0
							) {
								stopPortPolling();
							}
						},
						hasListener(fn) {
							return disconnectListeners.has(fn);
						},
						hasListeners() {
							return disconnectListeners.size > 0;
						},
					},
					postMessage(msg) {
						if (isClosed) return;
						enqueue(() =>
							safeSendMessage<NativeGenericReply>({
								type: "RUNTIME_PORT_POST_MESSAGE",
								extensionId: targetId,
								portId,
								payload: msg,
							}),
						);
					},
					disconnect() {
						if (isClosed) return;
						isClosed = true;
						stopPortPolling();
						enqueue(() =>
							safeSendMessage<NativeGenericReply>({
								type: "RUNTIME_PORT_DISCONNECT",
								extensionId: targetId,
								portId,
							}),
						);
					},
				};
			},
			onConnect: createNoopEvent(),
			onConnectExternal: createNoopEvent(),
			onMessage: createNoopEvent(),
			onMessageExternal: createNoopEvent(),
			onInstalled: createNoopEvent(),
			onStartup: createNoopEvent(),
		},
		storage: {
			local: makeStorageArea("local"),
			sync: makeStorageArea("sync"),
			session: makeStorageArea("session"),
			managed: makeStorageArea("managed"),
			onChanged: {
				addListener(fn) {
					storageListeners.add(fn);
					startStoragePolling();
				},
				removeListener(fn) {
					storageListeners.delete(fn);
					if (!hasAnyStorageListener()) {
						stopStoragePolling();
					}
				},
				hasListener(fn) {
					return storageListeners.has(fn);
				},
				hasListeners() {
					return storageListeners.size > 0;
				},
			},
		},
		i18n: {
			getMessage: (messageName, substitutions) => {
				if (!messageName) return "";
				const key = String(messageName).toLowerCase();
				let msg = messages[key];
				if (typeof msg !== "string") {
					if (key === "@@extension_id") return extensionId;
					if (key === "@@ui_locale") {
						return navigator.language || "en";
					}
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
				return withOptionalCallback(Promise.resolve(langs), cb, langs);
			},
			detectLanguage: (_text, cb) => {
				const res = { isReliable: false, languages: [] };
				return withOptionalCallback(Promise.resolve(res), cb, res);
			},
		},
		extension: {
			getURL,
			inIncognitoContext: false,
		},
	};
}

export function scheduleScriptExecution(
	runAt: string | undefined,
	fn: () => void,
): void {
	if (runAt === "document_idle") {
		if (typeof window.requestIdleCallback === "function") {
			window.requestIdleCallback(() => fn(), { timeout: 2000 });
		} else {
			setTimeout(fn, 100);
		}
	} else if (runAt === "document_end") {
		if (document.readyState === "loading") {
			document.addEventListener("DOMContentLoaded", () => fn(), {
				once: true,
			});
		} else {
			fn();
		}
	} else {
		fn();
	}
}

export function evaluateScopedScript(
	code: string,
	extensionId: string,
	scriptPath?: string,
	manifest?: Record<string, unknown>,
	messages?: Record<string, string>,
): void {
	logInfo(
		`Evaluating script for hosted extension: ${extensionId} (${scriptPath ?? "inline"})`,
	);
	const shim = createShim(extensionId, manifest, messages);
	const scopedGlobal = new Proxy(globalThis, {
		get(target, prop) {
			if (prop === "chrome" || prop === "browser") {
				return shim;
			}
			return Reflect.get(target, prop, target);
		},
	});
	try {
		const runner = new Function(
			"chrome",
			"browser",
			"window",
			"document",
			"globalThis",
			`${code}\n//# sourceURL=ext://${extensionId}/${scriptPath ?? "content.js"}`,
		) as (
			chrome: ScopedShim,
			browser: ScopedShim,
			window: Window,
			document: Document,
			scopedGlobal: typeof globalThis,
		) => void;
		runner(shim, shim, window, document, scopedGlobal);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		logError(`Error executing script for ${extensionId}:`, msg);
	}
}
