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
	const [tabsCount, setTabsCount] = useState<number | null>(null);

	const refresh = useCallback(async () => {
		const [res, tabRes] = await Promise.all([
			sendCounterMessage({ type: "GET_COUNT" }),
			sendCounterMessage({ type: "QUERY_TABS" }),
		]);
		const stored = await readStoredState();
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

		if (typeof tabRes.tabsCount === "number") {
			setTabsCount(tabRes.tabsCount);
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
			lastModifiedBy: "options",
			lastModifiedAt: new Date().toISOString(),
		}));
		const res = await sendCounterMessage({
			type: "INCREMENT_COUNT",
			delta,
			source: "options",
		});
		if (res.status === "ok" && typeof res.count === "number") {
			setCacheState({
				count: res.count,
				lastModifiedBy: "options",
				lastModifiedAt: new Date().toISOString(),
			});
		}
	};

	const handleReset = async () => {
		setCacheState({
			count: 0,
			lastModifiedBy: "options",
			lastModifiedAt: new Date().toISOString(),
		});
		const res = await sendCounterMessage({
			type: "RESET_COUNT",
			source: "options",
		});
		if (res.status === "ok") {
			setCacheState({
				count: 0,
				lastModifiedBy: "options",
				lastModifiedAt: new Date().toISOString(),
			});
		}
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
		<div className={styles.optionsShell}>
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
							onClick={() => void handleReset()}
						>
							reset
						</button>
						<button
							type="button"
							className={styles.linkBtn}
							onClick={() => void handleDelta(1)}
						>
							+1
						</button>
					</div>
				</div>
			</div>

			{tabsCount !== null && (
				<div className={styles.tabsStat}>
					{tabsCount} open {tabsCount === 1 ? "tab" : "tabs"}
				</div>
			)}
		</div>
	);
};

export default App;
