import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, beforeEach, describe, it } from "node:test";
import type { Torrent } from "webtorrent";

// Seed records are kept in a file, so the modules load once the tests have
// a folder of their own.
process.env.CONFIG_PATH = mkdtempSync(join(tmpdir(), "transfer-test-"));
let persistence: typeof import("./persistence");
let transfer: typeof import("./transfer");
before(async () => {
	persistence = await import("./persistence");
	transfer = await import("./transfer");
});

const owner = { provider: "ncore", account: "anna" };
type Answer = (error: Error | null, data?: unknown) => void;

/** A torrent with one peer and two trackers, the first the account's. */
function fakeTorrent(infoHash: string) {
	const requests: { url: string; answer: Answer }[] = [];
	const tracker = (announceUrl: string) => ({
		announceUrl,
		_request: (url: string, _params: unknown, answer: Answer) => {
			requests.push({ url, answer });
		},
	});
	const client = Object.assign(new EventEmitter(), {
		_trackers: [
			tracker("https://private.test/announce"),
			tracker("https://backup.test/announce"),
		],
		_getAnnounceOpts: undefined as (() => unknown) | undefined,
	});
	const torrent = Object.assign(new EventEmitter(), {
		infoHash,
		name: infoHash,
		length: 1000,
		downloaded: 0,
		destroyed: false,
		torrentFile: Buffer.from("d4:infod4:name1:xee"),
		discovery: { tracker: client },
	}) as unknown as Torrent & EventEmitter;
	const wire = new EventEmitter();
	transfer.trackTransfer(torrent);
	torrent.emit("wire", wire);
	persistence.claimSeedRecord(torrent, owner, () => false);
	transfer.keepTransferTotals(torrent, owner);

	/** Sends an announce to every tracker, as bittorrent-tracker does. */
	const announce = () => {
		const params = transfer.announceOpts.call(torrent) as Record<
			string,
			unknown
		>;
		for (const item of client._trackers)
			item._request(item.announceUrl, params, () => {});
		return params;
	};
	return { torrent, wire, client, requests, announce };
}

const saved = (infoHash: string) => persistence.getSeedTotals(infoHash, owner);

describe("transfer totals", () => {
	beforeEach(() => {
		for (const key of Object.keys(persistence.seedRecords))
			delete persistence.seedRecords[key];
	});

	it("counts piece data only and announces it", () => {
		const { wire, announce } = fakeTorrent("a1");
		wire.emit("download", 300);
		wire.emit("upload", 120);
		assert.deepEqual(announce(), { uploaded: 120, downloaded: 300 });
	});

	it("saves what the account's tracker confirmed", () => {
		const { wire, announce, requests } = fakeTorrent("a2");
		wire.emit("download", 300);
		announce();
		assert.deepEqual(saved("a2"), { uploaded: 0, downloaded: 0 });
		requests[0].answer(null, {});
		assert.deepEqual(saved("a2"), { uploaded: 0, downloaded: 300 });
	});

	it("does not save a failed announce", () => {
		const { wire, announce, requests } = fakeTorrent("a3");
		wire.emit("download", 300);
		announce();
		requests[0].answer(new Error("timeout"));
		assert.deepEqual(saved("a3"), { uploaded: 0, downloaded: 0 });
	});

	it("ignores the answers of other trackers", () => {
		const { wire, announce, requests } = fakeTorrent("a4");
		wire.emit("download", 300);
		announce();
		requests[1].answer(null, {});
		assert.deepEqual(saved("a4"), { uploaded: 0, downloaded: 0 });
	});

	it("saves each answer for its own request, never going back", () => {
		const { wire, announce, requests } = fakeTorrent("a5");
		wire.emit("download", 100);
		announce();
		wire.emit("download", 50);
		announce();
		// The newer request is answered first, then the older one.
		requests[2].answer(null, {});
		requests[0].answer(null, {});
		assert.deepEqual(saved("a5"), { uploaded: 0, downloaded: 150 });
	});

	it("announces and saves its counts when it is destroyed", () => {
		const { torrent, wire, client } = fakeTorrent("a6");
		wire.emit("upload", 700);
		transfer.prepareFinalAnnounce(torrent);
		assert.deepEqual(client._getAnnounceOpts?.(), {
			uploaded: 700,
			downloaded: 0,
			left: 1000,
		});
		assert.deepEqual(saved("a6"), { uploaded: 700, downloaded: 0 });
	});

	it("continues from what earlier sessions saved", () => {
		const first = fakeTorrent("a7");
		first.wire.emit("upload", 700);
		transfer.prepareFinalAnnounce(first.torrent);
		first.client._getAnnounceOpts?.();

		const second = fakeTorrent("a7");
		second.wire.emit("upload", 50);
		assert.equal(transfer.getTransfer(second.torrent).uploaded, 750);
		transfer.prepareFinalAnnounce(second.torrent);
		second.client._getAnnounceOpts?.();
		assert.deepEqual(saved("a7"), { uploaded: 750, downloaded: 0 });
	});
});
