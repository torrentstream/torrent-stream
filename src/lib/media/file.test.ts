import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	getReadableProgress,
	getReadableSize,
	getReadableSpeed,
	roundSpeed,
} from "./file";

describe("getReadableSize", () => {
	it("uses the unit that fits, from KB up", () => {
		assert.equal(getReadableSize(0), "0 B");
		assert.equal(getReadableSize(512), "0.5 KB");
		assert.equal(getReadableSize(512, "B"), "512 B");
		assert.equal(getReadableSize(1024 ** 2), "1 MB");
		assert.equal(getReadableSize(1.5 * 1024 ** 3), "1.5 GB");
		assert.equal(getReadableSize(1024 ** 5), "1 PB");
	});

	it("moves to the next unit when rounding reaches it", () => {
		assert.equal(getReadableSize(1024 ** 3 - 1), "1 GB");
		assert.equal(getReadableSize(1023.5 * 1024 ** 2), "1023.5 MB");
	});

	it("stays readable out of range", () => {
		assert.equal(getReadableSize(-100), "0 B");
		assert.equal(getReadableSize(Number.NaN), "0 B");
		assert.equal(getReadableSize(2 * 1024 ** 6), "2048 PB");
	});
});

describe("getReadableProgress", () => {
	it("reads 100% only when complete", () => {
		assert.equal(getReadableProgress(1), "100%");
		assert.equal(getReadableProgress(0.99996), "99.99%");
		assert.equal(getReadableProgress(0.5), "50%");
		assert.equal(getReadableProgress(0.57), "57%");
		assert.equal(getReadableProgress(0), "0%");
	});

	it("stays within 0% and 100%", () => {
		assert.equal(getReadableProgress(-0.01), "0%");
		assert.equal(getReadableProgress(1.2), "100%");
		assert.equal(getReadableProgress(Number.NaN), "0%");
	});
});

describe("speeds", () => {
	it("shows a slow transfer", () => {
		assert.equal(getReadableSpeed(0), "0 KB/s");
		assert.equal(getReadableSpeed(4000), "4 KB/s");
		assert.equal(roundSpeed(-5), 0);
	});

	it("rounds faster ones to 10 KB/s", () => {
		assert.equal(getReadableSpeed(123 * 1024), "120 KB/s");
		assert.equal(getReadableSpeed(1.5 * 1024 ** 2), "1.5 MB/s");
	});
});
