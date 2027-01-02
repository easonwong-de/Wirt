import type {
	ActiveTab,
	NativeActionClickReply,
	NativeGenericReply,
	NativeInstalledExtensionsReply,
	NativeInstallPackageReply,
	NativeMatchingScriptsReply,
	NativeOpenHostAppReply,
	NativePopupResourcesReply,
	NativeUninstallPackageReply,
	RuntimeMessage,
} from "@/types/extension";

const LOG_TAG = "[Wirt:Background]";

function logInfo(
	...args: readonly (string | number | boolean | null | undefined | object)[]
): void {
	console.log(LOG_TAG, ...args);
}

function logWarn(
	...args: readonly (string | number | boolean | null | undefined | object)[]
): void {
	console.warn(LOG_TAG, ...args);
}

function logError(
	...args: readonly (string | number | boolean | null | undefined | object)[]
): void {
	console.error(LOG_TAG, ...args);
}

type NativeEnvelope =
	| { readonly type: "GET_INSTALLED_EXTENSIONS" }
	| {
			readonly type: "DISPATCH_ACTION_CLICK";
			readonly extensionId: string;
			readonly tab?: ActiveTab;
	  }
	| { readonly type: "OPEN_HOST_APP" }
	| { readonly type: "GET_MATCHING_SCRIPTS"; readonly url: string }
	| {
			readonly type: "RUNTIME_SEND_MESSAGE";
			readonly extensionId: string;
			readonly source: {
				readonly tabId?: number;
				readonly frameId?: number;
				readonly url?: string;
			};
			readonly payload: unknown;
	  }
	| {
			readonly type: "RUNTIME_PORT_CONNECT";
			readonly extensionId: string;
			readonly portId: string;
			readonly name: string;
			readonly source: {
				readonly tabId?: number;
				readonly frameId?: number;
				readonly url?: string;
			};
	  }
	| {
			readonly type: "RUNTIME_PORT_POST_MESSAGE";
			readonly extensionId: string;
			readonly portId: string;
			readonly payload: unknown;
	  }
	| {
			readonly type: "RUNTIME_PORT_DISCONNECT";
			readonly extensionId: string;
			readonly portId: string;
	  }
	| {
			readonly type: "RUNTIME_PORT_GET_EVENTS";
			readonly extensionId: string;
			readonly portId: string;
			readonly sinceSeq?: number;
	  }
	| {
			readonly type: "STORAGE_GET";
			readonly extensionId: string;
			readonly area?: "local" | "sync" | "session" | "managed";
			readonly keys?: unknown;
	  }
	| {
			readonly type: "STORAGE_SET";
			readonly extensionId: string;
			readonly area?: "local" | "sync" | "session" | "managed";
			readonly items: Record<string, unknown>;
	  }
	| {
			readonly type: "STORAGE_REMOVE";
			readonly extensionId: string;
			readonly area?: "local" | "sync" | "session" | "managed";
			readonly keys: readonly string[];
	  }
	| {
			readonly type: "STORAGE_CLEAR";
			readonly extensionId: string;
			readonly area?: "local" | "sync" | "session" | "managed";
	  }
	| {
			readonly type: "STORAGE_GET_BYTES_IN_USE";
			readonly extensionId: string;
			readonly area?: "local" | "sync" | "session" | "managed";
			readonly keys?: unknown;
	  }
	| {
			readonly type: "STORAGE_GET_CHANGES";
			readonly extensionId: string;
			readonly sinceRevision?: number;
	  }
	| {
			readonly type: "GET_POPUP_RESOURCES";
			readonly extensionId: string;
			readonly popupPath: string;
	  }
	| {
			readonly type: "INSTALL_PACKAGE_FROM_URL";
			readonly downloadUrl: string;
			readonly referrer?: string;
	  }
	| { readonly type: "UNINSTALL_PACKAGE"; readonly extensionId: string }
	| {
			readonly type: "SYNC_TABS";
			readonly tabs: readonly Record<string, unknown>[];
	  };

function sendNativeEnvelope<T extends NativeGenericReply>(
	envelope: NativeEnvelope,
): Promise<T> {
	return new Promise((resolve) => {
		let settled = false;
		const timeoutMs =
			envelope.type === "INSTALL_PACKAGE_FROM_URL" ? 65000 : 8000;

		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			logError("Native messaging timed out for", envelope.type);
			resolve({ error: "Host connection timed out" } as T);
		}, timeoutMs);

		try {
			logInfo("Dispatching native message:", envelope.type, envelope);
			browser.runtime.sendNativeMessage(
				"application.id",
				envelope,
				(response: T | undefined) => {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					const err = browser.runtime.lastError;
					if (err) {
						logError(
							"Native messaging error for",
							envelope.type,
							err.message ?? "Unknown error",
						);
						const fallback: NativeGenericReply = {
							error: err.message ?? "Unknown error",
						};
						resolve(fallback as T);
					} else {
						logInfo(
							"Received native response for",
							envelope.type,
							response,
						);
						resolve(
							(response ??
								({
									status: "success",
								} as NativeGenericReply)) as T,
						);
					}
				},
			);
		} catch (err) {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			const message = err instanceof Error ? err.message : String(err);
			logError("Failed to invoke sendNativeMessage:", message);
			const fallback: NativeGenericReply = { error: message };
			resolve(fallback as T);
		}
	});
}

export default defineBackground(() => {
	logInfo("Background service worker initialised");

	const syncTabs = async () => {
		try {
			const tabs = await browser.tabs.query({});
			const payload = tabs.map((tab) => ({
				id: tab.id,
				index: tab.index,
				windowId: tab.windowId,
				active: tab.active,
				pinned: tab.pinned,
				title: tab.title ?? "",
				url: tab.url ?? "",
				status: tab.status ?? "complete",
			}));
			await sendNativeEnvelope<NativeGenericReply>({
				type: "SYNC_TABS",
				tabs: payload,
			});
		} catch (err) {
			logWarn(
				"Failed to sync tabs:",
				err instanceof Error ? err.message : String(err),
			);
		}
	};

	void syncTabs();
	browser.tabs.onCreated?.addListener?.(() => void syncTabs());
	browser.tabs.onRemoved?.addListener?.(() => void syncTabs());
	browser.tabs.onUpdated?.addListener?.(() => void syncTabs());
	browser.tabs.onActivated?.addListener?.(() => void syncTabs());

	browser.runtime.onMessage.addListener(
		(
			request: RuntimeMessage | null | undefined,
			sender: Browser.runtime.MessageSender,
			sendResponse: (response: NativeGenericReply) => void,
		): boolean => {
			if (!request || !request.type) {
				return false;
			}

			logInfo(
				"Received runtime message:",
				request.type,
				"from sender:",
				sender.url || `tab:${sender.tab?.id ?? "unknown"}`,
			);

			if (request.type === "GET_INSTALLED_EXTENSIONS") {
				sendNativeEnvelope<NativeInstalledExtensionsReply>({
					type: "GET_INSTALLED_EXTENSIONS",
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in GET_INSTALLED_EXTENSIONS:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "DISPATCH_ACTION_CLICK") {
				sendNativeEnvelope<NativeActionClickReply>({
					type: "DISPATCH_ACTION_CLICK",
					extensionId: request.extensionId,
					tab: request.tab,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in DISPATCH_ACTION_CLICK:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "OPEN_HOST_APP") {
				sendNativeEnvelope<NativeOpenHostAppReply>({
					type: "OPEN_HOST_APP",
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in OPEN_HOST_APP:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "GET_MATCHING_SCRIPTS") {
				sendNativeEnvelope<NativeMatchingScriptsReply>({
					type: "GET_MATCHING_SCRIPTS",
					url: request.url,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in GET_MATCHING_SCRIPTS:", message);
						sendResponse({ matchingExtensions: [] });
					});
				return true;
			}

			if (request.type === "RUNTIME_SEND_MESSAGE") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "RUNTIME_SEND_MESSAGE",
					extensionId: request.extensionId,
					source: {
						tabId: sender.tab?.id,
						frameId: sender.frameId,
						url: sender.url,
					},
					payload: request.payload,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in RUNTIME_SEND_MESSAGE:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "RUNTIME_PORT_CONNECT") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "RUNTIME_PORT_CONNECT",
					extensionId: request.extensionId,
					portId: request.portId,
					name: request.name,
					source: {
						tabId: sender.tab?.id,
						frameId: sender.frameId,
						url: sender.url,
					},
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in RUNTIME_PORT_CONNECT:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "RUNTIME_PORT_POST_MESSAGE") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "RUNTIME_PORT_POST_MESSAGE",
					extensionId: request.extensionId,
					portId: request.portId,
					payload: request.payload,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError(
							"Error in RUNTIME_PORT_POST_MESSAGE:",
							message,
						);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "RUNTIME_PORT_DISCONNECT") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "RUNTIME_PORT_DISCONNECT",
					extensionId: request.extensionId,
					portId: request.portId,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in RUNTIME_PORT_DISCONNECT:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "RUNTIME_PORT_GET_EVENTS") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "RUNTIME_PORT_GET_EVENTS",
					extensionId: request.extensionId,
					portId: request.portId,
					sinceSeq: request.sinceSeq,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in RUNTIME_PORT_GET_EVENTS:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "STORAGE_GET") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "STORAGE_GET",
					extensionId: request.extensionId,
					area: request.area,
					keys: request.keys,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in STORAGE_GET:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "STORAGE_SET") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "STORAGE_SET",
					extensionId: request.extensionId,
					area: request.area,
					items: request.items,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in STORAGE_SET:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "STORAGE_REMOVE") {
				const keys = Array.isArray(request.keys)
					? request.keys
					: [request.keys];
				sendNativeEnvelope<NativeGenericReply>({
					type: "STORAGE_REMOVE",
					extensionId: request.extensionId,
					area: request.area,
					keys,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in STORAGE_REMOVE:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "STORAGE_CLEAR") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "STORAGE_CLEAR",
					extensionId: request.extensionId,
					area: request.area,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in STORAGE_CLEAR:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "STORAGE_GET_BYTES_IN_USE") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "STORAGE_GET_BYTES_IN_USE",
					extensionId: request.extensionId,
					area: request.area,
					keys: request.keys,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in STORAGE_GET_BYTES_IN_USE:", message);
						sendResponse({ error: message, bytes: 0 });
					});
				return true;
			}

			if (request.type === "STORAGE_GET_CHANGES") {
				sendNativeEnvelope<NativeGenericReply>({
					type: "STORAGE_GET_CHANGES",
					extensionId: request.extensionId,
					sinceRevision: request.sinceRevision,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in STORAGE_GET_CHANGES:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "GET_POPUP_RESOURCES") {
				sendNativeEnvelope<NativePopupResourcesReply>({
					type: "GET_POPUP_RESOURCES",
					extensionId: request.extensionId,
					popupPath: request.popupPath,
				})
					.then((res) => sendResponse(res))
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in GET_POPUP_RESOURCES:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "INSTALL_PACKAGE_FROM_URL") {
				logInfo("Installing package from URL:", request.downloadUrl);
				sendNativeEnvelope<NativeInstallPackageReply>({
					type: "INSTALL_PACKAGE_FROM_URL",
					downloadUrl: request.downloadUrl,
					referrer: request.referrer,
				})
					.then((res) => {
						logInfo("Installation completed with response:", res);
						sendResponse(res);
					})
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in INSTALL_PACKAGE_FROM_URL:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			if (request.type === "UNINSTALL_PACKAGE") {
				logInfo("Uninstalling package:", request.extensionId);
				sendNativeEnvelope<NativeUninstallPackageReply>({
					type: "UNINSTALL_PACKAGE",
					extensionId: request.extensionId,
				})
					.then((res) => {
						logInfo("Uninstallation completed with response:", res);
						sendResponse(res);
					})
					.catch((err: Error | string) => {
						const message =
							err instanceof Error ? err.message : String(err);
						logError("Error in UNINSTALL_PACKAGE:", message);
						sendResponse({ error: message });
					});
				return true;
			}

			return false;
		},
	);

	browser.webNavigation.onBeforeNavigate.addListener((details) => {
		if (details.frameId !== 0) {
			return;
		}
		try {
			const url = new URL(details.url);
			const isCrx = url.pathname.endsWith(".crx");
			const isXpi =
				url.pathname.endsWith(".xpi") ||
				url.pathname.includes("/downloads/file/");

			if (isCrx || isXpi) {
				logInfo(
					"Navigation interceptor matched package URL:",
					details.url,
				);
				void sendNativeEnvelope<NativeInstallPackageReply>({
					type: "INSTALL_PACKAGE_FROM_URL",
					downloadUrl: details.url,
				});
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			logWarn("Error parsing navigation URL:", message);
		}
	});
});
