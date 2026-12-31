import type {
	CounterMessage,
	CounterResponse,
	CounterState,
} from "@/types/extension";

export const INITIAL_STATE: CounterState = {
	count: 0,
	lastModifiedBy: "initial",
	lastModifiedAt: new Date().toISOString(),
};

export async function readStoredState(): Promise<CounterState | null> {
	try {
		const result = await browser.storage.local.get<{
			readonly counterState?: CounterState;
		}>("counterState");
		const state = result?.counterState;
		if (state && typeof state.count === "number") {
			return state;
		}
	} catch (err) {
		void err;
	}
	return null;
}

export async function getStoredState(): Promise<CounterState> {
	return (await readStoredState()) ?? INITIAL_STATE;
}

export function formatCounterMeta(state: CounterState): string {
	return `${state.lastModifiedBy}\n${new Date(state.lastModifiedAt).toLocaleTimeString()}`;
}

export async function setStoredState(
	count: number,
	source: CounterState["lastModifiedBy"],
): Promise<CounterState> {
	const nextState: CounterState = {
		count,
		lastModifiedBy: source,
		lastModifiedAt: new Date().toISOString(),
	};
	await browser.storage.local.set({ counterState: nextState });
	try {
		await browser.storage.sync.set({ count });
	} catch (err) {
		void err;
	}
	return nextState;
}

export async function sendCounterMessage(
	message: CounterMessage,
): Promise<CounterResponse> {
	try {
		const res = await browser.runtime.sendMessage<
			CounterMessage,
			CounterResponse | undefined
		>(message);
		return res ?? { status: "ok" };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { status: "error", message: msg };
	}
}
