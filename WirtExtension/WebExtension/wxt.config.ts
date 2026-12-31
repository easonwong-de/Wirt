import { join } from "node:path";

import { defineConfig } from "wxt";

const { TARGET_BUILD_DIR, UNLOCALIZED_RESOURCES_FOLDER_PATH, CONFIGURATION } =
	process.env;

const isDebug = CONFIGURATION === "Debug";

const bundleResourcesDir =
	TARGET_BUILD_DIR && UNLOCALIZED_RESOURCES_FOLDER_PATH
		? join(TARGET_BUILD_DIR, UNLOCALIZED_RESOURCES_FOLDER_PATH)
		: undefined;

export default defineConfig({
	modules: ["@wxt-dev/module-react", "@wxt-dev/i18n/module"],
	manifest: {
		name: isDebug ? "Wirt (Debug)" : "__MSG_extName__",
		description: "__MSG_extDescription__",
		version: "0.1.0",
		permissions: ["nativeMessaging", "storage", "tabs", "webNavigation"],
		host_permissions: ["<all_urls>"],
		default_locale: "en",
		content_security_policy: {
			extension_pages:
				"script-src 'self'; frame-src 'self' http://127.0.0.1:* http://localhost:*;",
		},
	},
	outDir: bundleResourcesDir,
	outDirTemplate: "",
	hooks: {
		"build:before": () => {
			if (!bundleResourcesDir) {
				throw new Error(
					"Build the web extension through Xcode; TARGET_BUILD_DIR is not set.",
				);
			}
		},
	},
});
