import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { claimSeed } from "./seed-owner";

const anna = { provider: "ncore", account: "anna" };
const bela = { provider: "ncore", account: "bela" };
const seeds = () => true;
const stopped = () => false;

describe("claimSeed", () => {
	it("starts a record when there is none", () => {
		assert.equal(claimSeed(undefined, anna, seeds), "new");
	});

	it("keeps the account's own record", () => {
		assert.equal(claimSeed(anna, anna, stopped), "own");
	});

	it("leaves a record to an owner that still seeds", () => {
		assert.equal(claimSeed(anna, bela, seeds), "refused");
	});

	it("starts over once the owner stopped seeding", () => {
		assert.equal(claimSeed(anna, bela, stopped), "takeover");
	});

	it("tells accounts of different trackers apart", () => {
		const other = { provider: "insane", account: "anna" };
		assert.equal(claimSeed(anna, other, stopped), "takeover");
	});

	it("starts over with a record kept without an account", () => {
		// Nothing is seeded for a record without an account.
		assert.equal(claimSeed({ provider: "ncore" }, anna, stopped), "takeover");
	});
});
