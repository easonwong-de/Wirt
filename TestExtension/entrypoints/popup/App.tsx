import React, { useCallback, useEffect, useState } from "react";

import type { CounterState } from "@/types/extension";
import {
	formatCounterMeta,
	INITIAL_STATE,
	readStoredState,
	sendCounterMessage,
} from "@/utils/storage";

import styles from "./App.module.css";

export const App: React.FC = () => {
	const [storageState, setStorageState] = useState<CounterState | null>(null);
	const [cacheState, setCacheState] = useState<CounterState>(INITIAL_STATE);

	const refresh = useCallback(async () => {
		const [stored, res] = await Promise.all([
			readStoredState(),
			sendCounterMessage({ type: "GET_COUNT" }),
		]);
		setStorageState(stored);
		if (res.status === "ok" && typeof res.count === "number") {
			setCacheState({
				count: res.count,
				lastModifiedBy: res.lastModifiedBy ?? "background",
				lastModifiedAt: res.lastModifiedAt ?? new Date().toISOString(),
			});
		} else if (stored) {
			setCacheState(stored);
		}
	}, []);

	useEffect(() => {
		void refresh();
		const listener = (changes: {
			counterState?: { newValue?: CounterState };
		}) => {
			if (!("counterState" in changes)) {
				return;
			}
			const next = changes.counterState?.newValue;
			if (next && typeof next.count === "number") {
				setStorageState(next);
				setCacheState(next);
			} else {
				setStorageState(null);
			}
		};
		browser.storage?.onChanged?.addListener(listener);
		return () => {
			browser.storage?.onChanged?.removeListener(listener);
		};
	}, [refresh]);

	const handleDelta = async (delta: number) => {
		setCacheState((prev) => ({
			count: prev.count + delta,
			lastModifiedBy: "popup",
			lastModifiedAt: new Date().toISOString(),
		}));
		const res = await sendCounterMessage({
			type: "INCREMENT_COUNT",
			delta,
			source: "popup",
		});
		if (res.status === "ok" && typeof res.count === "number") {
			setCacheState({
				count: res.count,
				lastModifiedBy: "popup",
				lastModifiedAt: new Date().toISOString(),
			});
		}
	};

	const handlePortIncrement = () => {
		setCacheState((prev) => ({
			count: prev.count + 1,
			lastModifiedBy: "popup",
			lastModifiedAt: new Date().toISOString(),
		}));
		const port = browser.runtime.connect?.({
			name: "popup-counter-stream",
		});
		port?.postMessage?.({
			type: "PORT_STREAM_UPDATE",
			delta: 1,
		});
		setTimeout(() => port?.disconnect?.(), 80);
	};

	const handleOpenOptions = async () => {
		await sendCounterMessage({ type: "OPEN_OPTIONS_PAGE" });
	};

	const storageCount = storageState ? storageState.count : null;
	const isMismatch =
		storageCount !== null && storageCount !== cacheState.count;
	const storageClass =
		storageCount === null
			? styles.unknown
			: isMismatch
				? styles.mismatch
				: undefined;
	const cacheClass = isMismatch ? styles.mismatch : undefined;

	return (
		<div className={styles.counterShell}>
			<div className={styles.counterDisplay}>
				<div className={styles.counterColumn}>
					<span className={styles.counterLabel}>storage</span>
					<span className={`${styles.counterValue} ${storageClass ?? ""}`}>
						{storageCount ?? "?"}
					</span>
					<span className={styles.counterMeta}>
						{storageState ? formatCounterMeta(storageState) : "—"}
					</span>
				</div>
				<span className={styles.counterDivider}>|</span>
				<div className={styles.counterColumn}>
					<span className={styles.counterLabel}>cache</span>
					<span className={`${styles.counterValue} ${cacheClass ?? ""}`}>
						{cacheState.count}
					</span>
					<div className={styles.cacheActions}>
						<button
							type="button"
							className={styles.linkBtn}
							onClick={() => void handleDelta(1)}
						>
							+1
						</button>
						<button
							type="button"
							className={styles.linkBtn}
							onClick={handlePortIncrement}
						>
							+1 (port)
						</button>
					</div>
				</div>
			</div>

			<div className={styles.actions}>
				<button
					type="button"
					className={styles.btn}
					onClick={() => void handleOpenOptions()}
				>
					Open options page
				</button>
			</div>
		</div>
	);
};

export default App;
