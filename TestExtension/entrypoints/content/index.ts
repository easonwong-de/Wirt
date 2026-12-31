import "./style.css";
import type { CounterState } from "@/types/extension";
import {
	formatCounterMeta,
	INITIAL_STATE,
	readStoredState,
	sendCounterMessage,
} from "@/utils/storage";

const OVERLAY_ID = "wirt-test-overlay";

function updateOverlayUI(
	storageState: CounterState | null,
	cacheState: CounterState,
): void {
	const storageEl = document.getElementById("wirt-overlay-storage-value");
	const storageMetaEl = document.getElementById("wirt-overlay-storage-meta");
	const cacheEl = document.getElementById("wirt-overlay-cache-value");
	const storageCount = storageState ? storageState.count : null;
	const isMismatch =
		storageCount !== null && storageCount !== cacheState.count;
	if (storageEl) {
		storageEl.textContent = storageCount === null ? "?" : String(storageCount);
		storageEl.classList.toggle("is-unknown", storageCount === null);
		storageEl.classList.toggle("is-mismatch", isMismatch);
	}
	if (storageMetaEl) {
		storageMetaEl.textContent = storageState
			? formatCounterMeta(storageState)
			: "—";
	}
	if (cacheEl) {
		cacheEl.textContent = String(cacheState.count);
		cacheEl.classList.toggle("is-mismatch", isMismatch);
	}
}

async function mountOverlay(): Promise<void> {
	if (document.getElementById(OVERLAY_ID)) {
		return;
	}

	let storageState: CounterState | null = null;
	let cacheState: CounterState = INITIAL_STATE;

	const container = document.createElement("div");
	container.id = OVERLAY_ID;

	const numbersRow = document.createElement("div");
	numbersRow.className = "wirt-overlay-numbers";

	const storageCol = document.createElement("div");
	storageCol.className = "wirt-overlay-column";
	const storageLabel = document.createElement("span");
	storageLabel.className = "wirt-overlay-label";
	storageLabel.textContent = "storage";
	const storageValue = document.createElement("span");
	storageValue.id = "wirt-overlay-storage-value";
	storageValue.className = "wirt-overlay-number is-unknown";
	storageValue.textContent = "?";
	const storageMeta = document.createElement("span");
	storageMeta.id = "wirt-overlay-storage-meta";
	storageMeta.className = "wirt-overlay-meta";
	storageMeta.textContent = "—";
	storageCol.appendChild(storageLabel);
	storageCol.appendChild(storageValue);
	storageCol.appendChild(storageMeta);

	const divider = document.createElement("span");
	divider.className = "wirt-overlay-divider";
	divider.textContent = "|";

	const cacheCol = document.createElement("div");
	cacheCol.className = "wirt-overlay-column";
	const cacheLabel = document.createElement("span");
	cacheLabel.className = "wirt-overlay-label";
	cacheLabel.textContent = "cache";
	const cacheValue = document.createElement("span");
	cacheValue.id = "wirt-overlay-cache-value";
	cacheValue.className = "wirt-overlay-number";
	cacheValue.textContent = "0";
	const cacheActions = document.createElement("div");
	cacheActions.className = "wirt-overlay-cache-actions";
	const cacheIncBtn = document.createElement("button");
	cacheIncBtn.type = "button";
	cacheIncBtn.className = "wirt-overlay-link-btn";
	cacheIncBtn.textContent = "+1";
	cacheIncBtn.addEventListener("click", () => {
		cacheState = {
			count: cacheState.count + 1,
			lastModifiedBy: "content",
			lastModifiedAt: new Date().toISOString(),
		};
		updateOverlayUI(storageState, cacheState);
		void sendCounterMessage({
			type: "INCREMENT_COUNT",
			delta: 1,
			source: "content",
		}).then((res) => {
			if (res.status === "ok" && typeof res.count === "number") {
				cacheState = {
					count: res.count,
					lastModifiedBy: "content",
					lastModifiedAt: new Date().toISOString(),
				};
				updateOverlayUI(storageState, cacheState);
			}
		});
	});
	const cachePortBtn = document.createElement("button");
	cachePortBtn.type = "button";
	cachePortBtn.className = "wirt-overlay-link-btn";
	cachePortBtn.textContent = "+1 (port)";
	cachePortBtn.addEventListener("click", () => {
		cacheState = {
			count: cacheState.count + 1,
			lastModifiedBy: "content",
			lastModifiedAt: new Date().toISOString(),
		};
		updateOverlayUI(storageState, cacheState);
		try {
			const port = browser.runtime.connect?.({
				name: "content-counter-stream",
			});
			port?.postMessage?.({ type: "PORT_STREAM_UPDATE", delta: 1 });
			setTimeout(() => port?.disconnect?.(), 80);
		} catch (err) {
			console.warn("browser.runtime.connect error:", err);
		}
	});
	cacheActions.appendChild(cacheIncBtn);
	cacheActions.appendChild(cachePortBtn);
	cacheCol.appendChild(cacheLabel);
	cacheCol.appendChild(cacheValue);
	cacheCol.appendChild(cacheActions);

	numbersRow.appendChild(storageCol);
	numbersRow.appendChild(divider);
	numbersRow.appendChild(cacheCol);

	container.appendChild(numbersRow);

	(document.body || document.documentElement).appendChild(container);

	const stored = await readStoredState();
	if (stored) {
		storageState = stored;
		cacheState = stored;
	}
	updateOverlayUI(storageState, cacheState);

	browser.storage?.onChanged?.addListener((changes) => {
		if (!("counterState" in changes)) {
			return;
		}
		const next = changes.counterState?.newValue as CounterState | undefined;
		if (next && typeof next.count === "number") {
			storageState = next;
			cacheState = next;
		} else {
			storageState = null;
		}
		updateOverlayUI(storageState, cacheState);
	});
}

export default defineContentScript({
	matches: ["<all_urls>"],
	runAt: "document_idle",
	main() {
		if (!window.location.protocol.startsWith("http")) {
			return;
		}

		void mountOverlay();
	},
});
