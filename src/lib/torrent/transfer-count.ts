/** Bytes per second over the last few seconds, from the bytes added to it. */
export function createMeter(
	windowMs = 5000,
	slotMs = 500,
	now: () => number = Date.now,
) {
	const slots = new Map<number, number>();
	const slotCount = windowMs / slotMs;
	const current = () => {
		const slot = Math.floor(now() / slotMs);
		for (const key of slots.keys())
			if (key <= slot - slotCount) slots.delete(key);
		return slot;
	};
	return {
		add(bytes: number) {
			const slot = current();
			slots.set(slot, (slots.get(slot) ?? 0) + bytes);
		},
		rate() {
			current();
			let bytes = 0;
			for (const value of slots.values()) bytes += value;
			return (bytes * 1000) / windowMs;
		},
	};
}

export interface TransferTotals {
	uploaded: number;
	downloaded: number;
}

/** What a tracker has of an account once `announced` reaches it. */
export const addTotals = (
	base: TransferTotals,
	announced: TransferTotals,
): TransferTotals => ({
	uploaded: base.uploaded + announced.uploaded,
	downloaded: base.downloaded + announced.downloaded,
});
