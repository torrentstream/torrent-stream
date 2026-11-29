import { getRuntimeConfig } from "@/lib/config/runtime";
import type { RuntimeConfig } from "@/lib/config/schema";
import { applyTransferLimits, getTorrentClient } from "./clients";
import {
	claimSeedRecord,
	flushSeedRecords,
	trackUploads,
	updateSeedRecord,
} from "./persistence";
import { resumeSeedingTorrents } from "./seeding";
import type { TorrentStreamChunkStore } from "./store";
import {
	destroyTorrentInternal,
	getTorrentData,
	isSeedingEnabled,
	schedulePause,
	scheduleRemoval,
	seedsFor,
} from "./streams";

async function suspendAllTorrents(
	previousMode: RuntimeConfig["storage"]["mode"],
) {
	const torrentClient = getTorrentClient();
	const torrents = [...torrentClient.torrents];
	const interruptedStreams = torrents.reduce(
		(total, torrent) => total + (getTorrentData(torrent)?.streams.size ?? 0),
		0,
	);
	await Promise.all(
		torrents.map((torrent) =>
			destroyTorrentInternal(torrent, {
				preserveSeedState: true,
				forceDestroyStore: previousMode === "memory",
			}),
		),
	);
	return interruptedStreams;
}

export async function applyRuntimeTorrentConfig(previous: RuntimeConfig) {
	const current = getRuntimeConfig().config;
	if (
		previous.storage.mode !== current.storage.mode ||
		previous.storage.path !== current.storage.path
	) {
		// Storage is chosen per torrent when it is added, so the clients stay:
		// removing every torrent and resuming seeding applies the new storage.
		const interruptedStreams = await suspendAllTorrents(previous.storage.mode);
		await resumeSeedingTorrents();
		return { interruptedStreams, torrentsReloaded: true };
	}

	applyTransferLimits();
	const operations: Promise<void>[] = [];
	const torrentClient = getTorrentClient();
	for (const torrent of [...torrentClient.torrents]) {
		const data = getTorrentData(torrent);
		if (!data) continue;
		for (const stream of data.streams.values()) stream.refreshTimeout();
		if (current.storage.mode === "memory") {
			(torrent.store as TorrentStreamChunkStore).refreshCapacity(
				data.streams.size,
			);
		} else {
			if (data.streams.size === 0) schedulePause(torrent);
			const enabled = isSeedingEnabled(data.provider, data.account);
			if (enabled && !data.seed) {
				// Not while another account still seeds it: it stays theirs.
				if (claimSeedRecord(torrent, data, seedsFor)) {
					data.uploads ??= trackUploads(torrent, data);
					data.seed = true;
				}
			} else if (!enabled && data.seed) {
				// Its uploads stay counted: the record is kept.
				updateSeedRecord(torrent, data.uploads);
				data.seed = false;
				if (data.streams.size === 0) {
					operations.push(
						destroyTorrentInternal(torrent, { preserveSeedState: true }),
					);
					continue;
				}
			}
		}
		if (!data.seed && data.streams.size === 0) scheduleRemoval(torrent);
	}
	await Promise.all(operations);
	await resumeSeedingTorrents();
	flushSeedRecords(true);
	return { interruptedStreams: 0, torrentsReloaded: false };
}
