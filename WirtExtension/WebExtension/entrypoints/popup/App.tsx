import React, { useCallback, useEffect, useRef, useState } from "react";

import { DisconnectedView } from "@/components/DisconnectedView";
import { EmptyView } from "@/components/EmptyView";
import { ExtensionItem } from "@/components/ExtensionItem";
import { Header } from "@/components/Header";
import { Icon } from "@/components/Icon";
import { PopupFrame } from "@/components/PopupFrame";
import type {
	ActiveTab,
	ExtensionDescriptor,
	NativeGenericReply,
	NativeInstalledExtensionsReply,
	PortEvent,
	StorageChangeEvent,
} from "@/types/extension";

import styles from "./App.module.css";

type ConnectionState = "loading" | "connected" | "disconnected";

interface PopupBridgeRequest {
	readonly type: "WIRT_POPUP_BRIDGE_REQUEST";
	readonly api: string;
	readonly extensionId?: string;
	readonly requestId: string;
	readonly payload?: unknown;
	readonly area?: "local" | "sync" | "session" | "managed";
	readonly keys?: unknown;
	readonly items?: Record<string, unknown>;
	readonly portId?: string;
	readonly name?: string;
	readonly message?: unknown;
	readonly queryInfo?: Record<string, unknown>;
	readonly tabId?: number;
}

function isPopupBridgeRequest(data: unknown): data is PopupBridgeRequest {
	return (
		typeof data === "object" &&
		data !== null &&
		"type" in data &&
		data.type === "WIRT_POPUP_BRIDGE_REQUEST" &&
		"api" in data &&
		typeof data.api === "string" &&
		"requestId" in data &&
		typeof data.requestId === "string"
	);
}

export const App: React.FC = () => {
	const [connectionState, setConnectionState] =
		useState<ConnectionState>("loading");
	const [extensions, setExtensions] = useState<
		readonly ExtensionDescriptor[]
	>([]);
	const [activeExtension, setActiveExtension] =
		useState<ExtensionDescriptor | null>(null);
	const [popupUrl, setPopupUrl] = useState<string>("");
	const [popupHtml, setPopupHtml] = useState<string>("");
	const [popupHeight, setPopupHeight] = useState<number | null>(null);
	const [activeTab, setActiveTab] = useState<ActiveTab | null>(null);
	const popupIframeRef = useRef<HTMLIFrameElement | null>(null);
	const portQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
	const openPortIdsRef = useRef<Set<string>>(new Set());

	const loadExtensions = useCallback(async () => {
		try {
			const response = await browser.runtime.sendMessage<
				{ readonly type: "GET_INSTALLED_EXTENSIONS" },
				NativeInstalledExtensionsReply | undefined
			>({ type: "GET_INSTALLED_EXTENSIONS" });

			if (!response || response.error) {
				setConnectionState("disconnected");
				return;
			}

			setExtensions(response.extensions ?? []);
			setConnectionState("connected");

			const tabs = await browser.tabs.query({
				active: true,
				currentWindow: true,
			});
			if (tabs.length > 0 && tabs[0]) {
				setActiveTab({
					id: tabs[0].id,
					url: tabs[0].url,
					windowId: tabs[0].windowId,
					title: tabs[0].title,
				});
			}
		} catch {
			setConnectionState("disconnected");
		}
	}, []);

	useEffect(() => {
		void loadExtensions();
	}, [loadExtensions]);

	useEffect(() => {
		const handleMessage = async (event: MessageEvent<unknown>) => {
			if (!isPopupBridgeRequest(event.data)) return;

			const sourceWindow = event.source as Window | null;
			if (!sourceWindow) return;

			const {
				api,
				extensionId,
				requestId,
				payload,
				area,
				keys,
				items,
				portId,
				name,
				message,
				queryInfo,
				tabId,
			} = event.data;

			const reply = (result: unknown, error?: string) => {
				sourceWindow.postMessage(
					{
						type: "WIRT_POPUP_BRIDGE_RESPONSE",
						requestId,
						result,
						error,
					},
					"*",
				);
			};

			try {
				if (api === "runtime.sendMessage") {
					const res: unknown = await browser.runtime.sendMessage({
						type: "RUNTIME_SEND_MESSAGE",
						extensionId,
						payload,
					});
					reply(res);
				} else if (api === "storage.get") {
					const res = await browser.runtime.sendMessage<
						{
							readonly type: "STORAGE_GET";
							readonly extensionId?: string;
							readonly area?:
								"local" | "sync" | "session" | "managed";
							readonly keys?: unknown;
						},
						{ readonly data?: unknown } | undefined
					>({ type: "STORAGE_GET", extensionId, area, keys });
					reply(res?.data ?? {});
				} else if (api === "storage.getBytesInUse") {
					const res = await browser.runtime.sendMessage<
						{
							readonly type: "STORAGE_GET_BYTES_IN_USE";
							readonly extensionId?: string;
							readonly area?:
								"local" | "sync" | "session" | "managed";
							readonly keys?: unknown;
						},
						{ readonly bytes?: number } | undefined
					>({
						type: "STORAGE_GET_BYTES_IN_USE",
						extensionId,
						area,
						keys,
					});
					reply(res?.bytes ?? 0);
				} else if (api === "storage.set") {
					await browser.runtime.sendMessage({
						type: "STORAGE_SET",
						extensionId,
						area,
						items: items ?? {},
					});
					reply({ status: "success" });
				} else if (api === "storage.remove") {
					await browser.runtime.sendMessage({
						type: "STORAGE_REMOVE",
						extensionId,
						area,
						keys: keys ?? [],
					});
					reply({ status: "success" });
				} else if (api === "storage.clear") {
					await browser.runtime.sendMessage({
						type: "STORAGE_CLEAR",
						extensionId,
						area,
					});
					reply({ status: "success" });
				} else if (api === "runtime.portConnect") {
					const id = portId ?? "";
					openPortIdsRef.current.add(id);
					const prev =
						portQueuesRef.current.get(id) ?? Promise.resolve();
					const next = prev
						.then(async () => {
							await browser.runtime.sendMessage({
								type: "RUNTIME_PORT_CONNECT",
								extensionId,
								portId: id,
								name: name ?? "",
							});
						})
						.catch(() => {});
					portQueuesRef.current.set(id, next);
					await next;
					reply({ status: "success" });
				} else if (api === "runtime.portPostMessage") {
					const id = portId ?? "";
					const prev =
						portQueuesRef.current.get(id) ?? Promise.resolve();
					const next = prev
						.then(async () => {
							await browser.runtime.sendMessage({
								type: "RUNTIME_PORT_POST_MESSAGE",
								extensionId,
								portId: id,
								payload: message,
							});
						})
						.catch(() => {});
					portQueuesRef.current.set(id, next);
					await next;
					reply({ status: "success" });
				} else if (api === "runtime.portDisconnect") {
					const id = portId ?? "";
					const prev =
						portQueuesRef.current.get(id) ?? Promise.resolve();
					const next = prev
						.then(async () => {
							await browser.runtime.sendMessage({
								type: "RUNTIME_PORT_DISCONNECT",
								extensionId,
								portId: id,
							});
						})
						.catch(() => {})
						.finally(() => {
							openPortIdsRef.current.delete(id);
							portQueuesRef.current.delete(id);
						});
					portQueuesRef.current.set(id, next);
					await next;
					reply({ status: "success" });
				} else if (api === "runtime.openOptionsPage") {
					await browser.runtime.sendMessage({
						type: "OPEN_HOST_APP",
					});
					reply({ status: "success" });
				} else if (api === "tabs.query") {
					const tabs = await browser.tabs.query(queryInfo ?? {});
					reply(tabs);
				} else if (api === "tabs.get") {
					if (typeof tabId === "number") {
						const tab = await browser.tabs.get(tabId);
						reply(tab);
					} else {
						reply(undefined);
					}
				} else if (api === "tabs.getCurrent") {
					const tabs = await browser.tabs.query({
						active: true,
						currentWindow: true,
					});
					reply(tabs[0]);
				} else if (api === "runtime.reload") {
					reply({ status: "success" });
				} else if (
					api === "action.setBadgeText" ||
					api === "action.setBadgeBackgroundColor" ||
					api === "action.setBadgeTextColor" ||
					api === "action.setTitle" ||
					api === "action.setIcon" ||
					api === "action.setPopup" ||
					api === "action.enable" ||
					api === "action.disable"
				) {
					reply({ status: "success" });
				} else {
					reply(null, `Unsupported API: ${api}`);
				}
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				reply(null, msg);
			}
		};

		const onMessage = (event: MessageEvent<unknown>): void => {
			if (
				typeof event.data === "object" &&
				event.data !== null &&
				"type" in event.data &&
				event.data.type === "WIRT_POPUP_RESIZE" &&
				"height" in event.data &&
				typeof event.data.height === "number"
			) {
				if (event.data.height > 0) {
					setPopupHeight(Math.ceil(event.data.height));
				}
				return;
			}
			void handleMessage(event);
		};

		window.addEventListener("message", onMessage);
		return () => {
			window.removeEventListener("message", onMessage);
		};
	}, []);

	useEffect(() => {
		if (!activeExtension) {
			return;
		}
		let cancelled = false;
		let isPolling = false;
		let isPortPolling = false;
		let lastRevision: number | undefined = undefined;
		let lastPortSeq: number | undefined = undefined;

		const poll = async () => {
			if (cancelled || isPolling) {
				return;
			}
			isPolling = true;
			try {
				const res = await browser.runtime.sendMessage<
					{
						readonly type: "STORAGE_GET_CHANGES";
						readonly extensionId: string;
						readonly sinceRevision?: number;
					},
					NativeGenericReply | undefined
				>({
					type: "STORAGE_GET_CHANGES",
					extensionId: activeExtension.id,
					sinceRevision: lastRevision,
				});
				if (cancelled || !res) {
					return;
				}
				if (typeof res.revision === "number") {
					lastRevision = res.revision;
				}
				if (Array.isArray(res.events) && res.events.length > 0) {
					const targetWindow = popupIframeRef.current?.contentWindow;
					if (targetWindow) {
						for (const event of res.events as readonly StorageChangeEvent[]) {
							targetWindow.postMessage(
								{
									type: "WIRT_STORAGE_CHANGED",
									changes: event.changes,
									areaName: event.areaName || "local",
								},
								"*",
							);
						}
					}
				}
			} catch {
				// Ignored
			} finally {
				isPolling = false;
			}
		};

		const pollPorts = async () => {
			if (
				cancelled ||
				isPortPolling ||
				openPortIdsRef.current.size === 0
			) {
				return;
			}
			isPortPolling = true;
			try {
				const res = await browser.runtime.sendMessage<
					{
						readonly type: "RUNTIME_PORT_GET_EVENTS";
						readonly extensionId: string;
						readonly portId: string;
						readonly sinceSeq?: number;
					},
					NativeGenericReply | undefined
				>({
					type: "RUNTIME_PORT_GET_EVENTS",
					extensionId: activeExtension.id,
					portId: "",
					sinceSeq: lastPortSeq,
				});
				if (cancelled || !res) {
					return;
				}
				if (typeof res.seq === "number") {
					lastPortSeq = res.seq;
				}
				if (Array.isArray(res.events) && res.events.length > 0) {
					const targetWindow = popupIframeRef.current?.contentWindow;
					if (targetWindow) {
						for (const event of res.events as readonly PortEvent[]) {
							if (event.type === "message") {
								targetWindow.postMessage(
									{
										type: "WIRT_PORT_MESSAGE",
										portId: event.portId,
										message: event.message,
									},
									"*",
								);
							} else if (event.type === "disconnect") {
								openPortIdsRef.current.delete(event.portId);
								targetWindow.postMessage(
									{
										type: "WIRT_PORT_DISCONNECT",
										portId: event.portId,
									},
									"*",
								);
							}
						}
					}
				}
			} catch {
				// Ignored
			} finally {
				isPortPolling = false;
			}
		};

		void poll();
		const timer = setInterval(() => {
			void poll();
			void pollPorts();
		}, 350);

		return () => {
			cancelled = true;
			clearInterval(timer);
		};
	}, [activeExtension]);

	const handleOpenHostApp = useCallback(async () => {
		try {
			await browser.runtime.sendMessage({ type: "OPEN_HOST_APP" });
		} catch {
			// Ignored
		}
	}, []);

	const handleExtensionClick = useCallback(
		async (ext: ExtensionDescriptor) => {
			if (ext.actionType === "popup") {
				setActiveExtension(ext);
				setPopupUrl("");
				setPopupHtml("");
				setPopupHeight(null);
				try {
					const res = await browser.runtime.sendMessage<
						{
							readonly type: "GET_POPUP_RESOURCES";
							readonly extensionId: string;
							readonly popupPath?: string;
						},
						| { readonly url?: string; readonly html?: string }
						| undefined
					>({
						type: "GET_POPUP_RESOURCES",
						extensionId: ext.id,
						popupPath: ext.popupPath,
					});
					if (res?.url) {
						setPopupUrl(res.url);
					} else {
						setPopupHtml(
							res?.html ??
								"<html><body><p>Popup could not be loaded.</p></body></html>",
						);
					}
				} catch {
					setPopupHtml(
						"<html><body><p>Failed to load popup.</p></body></html>",
					);
				}
				return;
			}

			if (ext.actionType === "click") {
				try {
					await browser.runtime.sendMessage({
						type: "DISPATCH_ACTION_CLICK",
						extensionId: ext.id,
						tab: activeTab ?? undefined,
					});
				} finally {
					window.close();
				}
			}
		},
		[activeTab],
	);

	return (
		<div className={styles.container}>
			{activeExtension !== null ? (
				<>
					<Header
						title={activeExtension.name}
						iconUrl={activeExtension.iconUrl}
						onActionClick={() => {
							setActiveExtension(null);
							setPopupHeight(null);
						}}
						actionIcon={<Icon type="close" size={11} />}
						actionTooltip={i18n.t("closeTooltip")}
					/>
					<PopupFrame
						iframeRef={popupIframeRef}
						src={popupUrl || undefined}
						srcDoc={popupUrl ? undefined : popupHtml}
						height={popupHeight}
						title={activeExtension.name}
					/>
				</>
			) : connectionState === "disconnected" ? (
				<DisconnectedView onRefresh={() => void loadExtensions()} />
			) : connectionState === "connected" ? (
				<>
					<Header
						title={i18n.t("installedExtensionsTitle")}
						icon={<Icon type="extension" size={16} />}
						onActionClick={() => void handleOpenHostApp()}
						actionIcon={<Icon type="cog" size={13} />}
						actionTooltip={i18n.t("openHostAppTooltip")}
					/>
					{extensions.length === 0 ? (
						<EmptyView />
					) : (
						<div className={styles.extensionList}>
							{extensions.map((ext) => (
								<ExtensionItem
									key={ext.id}
									extension={ext}
									onClick={handleExtensionClick}
								/>
							))}
						</div>
					)}
				</>
			) : null}
		</div>
	);
};

export default App;
