export type ActionType = "popup" | "click" | "none";

export interface ExtensionDescriptor {
	readonly id: string;
	readonly name: string;
	readonly description?: string;
	readonly version: string;
	readonly actionType: ActionType;
	readonly popupPath: string;
	readonly badgeText: string;
	readonly badgeColor: string;
	readonly iconUrl?: string;
}

export interface ActiveTab {
	readonly id?: number;
	readonly url?: string;
	readonly windowId?: number;
	readonly title?: string;
}

export interface MatchingScriptItem {
	readonly code: string;
	readonly path?: string;
	readonly runAt?: string;
	readonly allFrames?: boolean;
}

export interface MatchingExtension {
	readonly id: string;
	readonly styles?: readonly string[];
	readonly scripts?: readonly MatchingScriptItem[];
	readonly manifest?: Record<string, unknown>;
	readonly messages?: Record<string, string>;
}

export interface NativeInstalledExtensionsReply {
	readonly status?: "success" | "error";
	readonly extensions?: readonly ExtensionDescriptor[];
	readonly error?: string;
}

export interface NativeActionClickReply {
	readonly status: "success" | "error";
	readonly error?: string;
}

export interface NativeMatchingScriptsReply {
	readonly matchingExtensions?: readonly MatchingExtension[];
	readonly error?: string;
}

export interface NativeInstallPackageReply {
	readonly status: "success" | "error";
	readonly extensionId?: string;
	readonly name?: string;
	readonly message?: string;
	readonly error?: string;
}

export interface NativeUninstallPackageReply {
	readonly status: "success" | "error";
	readonly extensionId?: string;
	readonly message?: string;
	readonly error?: string;
}

export interface NativeOpenHostAppReply {
	readonly status: "success" | "error";
	readonly error?: string;
}

export interface NativePopupResourcesReply {
	readonly status: "success" | "error";
	readonly html?: string;
	readonly url?: string;
	readonly error?: string;
}

export interface StorageChangeEvent {
	readonly revision: number;
	readonly areaName: string;
	readonly changes: Record<string, { readonly oldValue?: unknown; readonly newValue?: unknown }>;
}

export interface PortEvent {
	readonly seq: number;
	readonly portId: string;
	readonly type: "message" | "disconnect";
	readonly message?: unknown;
}

export interface NativeGenericReply {
	readonly status?: string;
	readonly error?: string;
	readonly extensions?: readonly ExtensionDescriptor[];
	readonly matchingExtensions?: readonly MatchingExtension[];
	readonly extensionId?: string;
	readonly name?: string;
	readonly message?: string;
	readonly data?: Record<string, unknown>;
	readonly html?: string;
	readonly revision?: number;
	readonly events?: readonly StorageChangeEvent[] | readonly PortEvent[];
	readonly seq?: number;
	readonly bytes?: number;
}

export type NativeResponse =
	| NativeInstalledExtensionsReply
	| NativeActionClickReply
	| NativeMatchingScriptsReply
	| NativeInstallPackageReply
	| NativeUninstallPackageReply
	| NativeOpenHostAppReply
	| NativePopupResourcesReply
	| NativeGenericReply;

export type RuntimeMessage =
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
			readonly payload: unknown;
	  }
	| {
			readonly type: "RUNTIME_PORT_CONNECT";
			readonly extensionId: string;
			readonly portId: string;
			readonly name: string;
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
			readonly type: "INSTALL_PACKAGE_FROM_URL";
			readonly downloadUrl: string;
			readonly referrer?: string;
	  }
	| { readonly type: "UNINSTALL_PACKAGE"; readonly extensionId: string }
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
			readonly keys: readonly string[] | string;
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
	  };
