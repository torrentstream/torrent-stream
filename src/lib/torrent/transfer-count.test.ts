import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addTotals, createMeter } from "./transfer-count";

describe("createMeter", () => {
	const clock = () => {
		let time = 1_000_000;
		return { now: () => time, advance: (ms: number) => (time += ms) };
	};

	it("is zero with nothing added", () => {
		const { now } = clock();
		assert.equal(createMeter(5000, 500, now).rate(), 0);
	});

	it("averages over its window", () => {
		const { now, advance } = clock();
		const meter = createMeter(5000, 500, now);
		meter.add(16384);
		advance(1000);
		meter.add(16384);
		assert.equal(meter.rate(), (2 * 16384) / 5);
	});

	it("forgets what left the window", () => {
		const { now, advance } = clock();
		const meter = createMeter(5000, 500, now);
		meter.add(16384);
		advance(5000);
		assert.equal(meter.rate(), 0);
	});

	it("keeps what is still in the window", () => {
		const { now, advance } = clock();
		const meter = createMeter(5000, 500, now);
		meter.add(5000);
		advance(4500);
		assert.equal(meter.rate(), 1000);
	});
});

describe("addTotals", () => {
	it("adds a session's announce to the earlier sessions", () => {
		assert.deepEqual(
			addTotals(
				{ uploaded: 100, downloaded: 50 },
				{ uploaded: 10, downloaded: 5 },
			),
			{ uploaded: 110, downloaded: 55 },
		);
	});
});
