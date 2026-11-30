import type { Torrent, TorrentFile } from "webtorrent";
import { getRuntimeConfig } from "@/lib/config/runtime";
import { logger } from "@/lib/logging/logger";
import { LRU } from "@/lib/lru";
import { seedingAccounts } from "@/lib/search/accounts";
import { getTorrentClient } from "./clients";
import {
	claimSeedRecord,
	dropSeedRecord,
	flushSeedRecords,
	recordStreamedFile,
	seedRecords,
} from "./persistence";
import { type RemovalOptions, shouldDestroyStore } from "./removal";
import type { SeedOwner } from "./seed-owner";
import { TorrentStreamChunkStore } from "./store";
import {
	getTransfer,
	keepTransferTotals,
	prepareFinalAnnounce,
} from "./transfer";

export interface TorrentData {
	provider?: string;
	/** The tracker it was found on, when the provider names one. */
	tracker?: string;
	/** The tracker account it was found with, for trackers with a login. */
	account?: string;
	uris: Set<string>;
	streams: Map<string, TorrentStream>;
	speeds: LRU<number, { date: Date; upload: number; download: number }>;
	removalTimeout?: NodeJS.Timeout;
	/** Whether it is seeded for its tracker account. */
	seed: boolean;
	streamedFiles: Set<string>;
	/** When a seed requirement check first found the torrent not required. */
	unrequiredSince?: number;
}

declare global {
	var torrentDataMap: Map<Torrent, TorrentData> | undefined;
	var torrentStatsInterval: NodeJS.Timeout | undefined;
	var torrentShutdownHandlersRegistered: boolean | undefined;
}

if (!global.torrentDataMap) global.torrentDataMap = new Map();

const torrentData = global.torrentDataMap;

if (!global.torrentStatsInterval) {
	global.torrentStatsInterval = setInterval(() => {
		getTorrentClient().torrents.forEach((torrent) => {
			const data = torrentData.get(torrent);
			if (!data) return;
			const now = new Date();
			const transfer = getTransfer(torrent);
			data.speeds.put(now.getTime(), {
				date: now,
				download: transfer.downloadSpeed,
				upload: transfer.uploadSpeed,
			});
		});
		flushSeedRecords();
	}, 1000);
}

/** Whether a profile still seeds for the account a torrent was found with. */
export function isSeedingEnabled(
	provider: string | undefined,
	account: string | undefined,
) {
	return (
		getRuntimeConfig().config.storage.mode === "file" &&
		account !== undefined &&
		seedingAccounts().some(
			(item) => item.provider === provider && item.username === account,
		)
	);
}

export const seedsFor = (owner: SeedOwner) =>
	isSeedingEnabled(owner.provider, owner.account);

export class TorrentStream {
	id: string;
	torrent: Torrent;
	files = new Map<string, TorrentFile>();
	timeout?: NodeJS.Timeout;

	constructor(id: string, torrent: Torrent) {
		this.id = id;
		this.torrent = torrent;
	}

	refreshTimeout() {
		clearTimeout(this.timeout);
		this.timeout = setTimeout(() => {
			unregisterStream(this.id, this.torrent);
		}, getRuntimeConfig().config.torrent.idleTimeout);
	}
}

function unregisterTorrent(torrent: Torrent, preserveSeedState: boolean) {
	const data = torrentData.get(torrent);
	if (data) {
		clearTimeout(data.removalTimeout);
		data.streams.forEach((stream) => {
			clearTimeout(stream.timeout);
		});
		torrentData.delete(torrent);
	}
	if (!preserveSeedState && seedRecords[torrent.infoHash]) {
		dropSeedRecord(torrent.infoHash);
	}
	logger.info(
		`${preserveSeedState ? "Torrent suspended" : "Torrent removed"}: ${torrent.name} (${torrent.infoHash})`,
	);
	runGarbageCollection("A torrent was removed");
}

export async function destroyTorrentInternal(
	torrent: Torrent,
	options: RemovalOptions = {},
) {
	flushSeedRecords(true);
	const destroyStore = shouldDestroyStore(
		getRuntimeConfig().config.storage,
		options,
	);
	return new Promise<void>((resolve) => {
		if (torrent.destroyed) {
			unregisterTorrent(torrent, options.preserveSeedState ?? false);
			resolve();
			return;
		}
		prepareFinalAnnounce(torrent);
		torrent.destroy({ destroyStore }, (error) => {
			if (error) logger.error(error);
			unregisterTorrent(torrent, options.preserveSeedState ?? false);
			resolve();
		});
	});
}

export function destroyTorrent(torrent: Torrent, deleteFiles?: boolean) {
	return destroyTorrentInternal(torrent, { deleteFiles });
}

/**
 * (Re)starts the countdown after which an idle torrent is removed. Every
 * registered torrent that is neither seeding nor streaming must have one
 * pending, otherwise it would stay in the client forever.
 */
export function scheduleRemoval(torrent: Torrent) {
	const data = torrentData.get(torrent);
	if (!data || data.seed || data.streams.size > 0) return;
	clearTimeout(data.removalTimeout);
	data.removalTimeout = setTimeout(() => {
		data.removalTimeout = undefined;
		if (torrent.destroyed) {
			unregisterTorrent(torrent, Boolean(seedRecords[torrent.infoHash]));
			return;
		}
		// Seeding may have been enabled, or a stream started, since scheduling.
		if (data.seed || data.streams.size > 0) return;
		const preserveSeedState = Boolean(seedRecords[torrent.infoHash]);
		logger.debug(
			`${preserveSeedState ? "Suspending" : "Removing"} idle torrent: ${torrent.name} (${torrent.infoHash})`,
		);
		void destroyTorrentInternal(torrent, { preserveSeedState });
	}, getRuntimeConfig().config.torrent.removeTimeout);
}

if (!global.torrentShutdownHandlersRegistered) {
	global.torrentShutdownHandlersRegistered = true;
	// Each torrent tells its trackers its final counts, as when it is removed,
	// for a few seconds at most. Its files stay.
	const shutdown = () => {
		const exit = () => {
			flushSeedRecords(true);
			process.exit(0);
		};
		setTimeout(exit, 3000);
		// Not `getTorrentClient()`: it would start a client just to stop it.
		const torrents = global.torrentClientInstance?.torrents ?? [];
		const stopped = torrents.map(
			(torrent) =>
				new Promise<void>((resolve) => {
					prepareFinalAnnounce(torrent);
					torrent.destroy({ destroyStore: false }, () => resolve());
				}),
		);
		void Promise.all(stopped).then(exit);
	};
	process.once("SIGTERM", shutdown);
	process.once("SIGINT", shutdown);
}

export function getSeedStats(torrent: Torrent) {
	const data = torrentData.get(torrent);
	if (!data?.seed) return undefined;
	return { seeding: data.streams.size === 0 };
}

export function getTorrentByUri(uri: string) {
	for (const [torrent, data] of torrentData) {
		if (!torrent.destroyed && data.uris.has(uri)) return torrent;
	}
	return undefined;
}

export function registerTorrent(
	torrent: Torrent,
	provider?: string,
	uri?: string,
	account?: string,
	tracker?: string,
) {
	const existing = torrentData.get(torrent);
	if (existing) {
		if (uri) existing.uris.add(uri);
		return;
	}
	const storageMode = getRuntimeConfig().config.storage.mode;
	if (storageMode === "memory")
		torrent.store = new TorrentStreamChunkStore(torrent);
	const owner = { provider, account };
	const seed =
		isSeedingEnabled(provider, account) &&
		claimSeedRecord(torrent, owner, seedsFor);
	torrentData.set(torrent, {
		provider,
		tracker,
		account,
		uris: new Set(uri ? [uri] : []),
		streams: new Map(),
		speeds: new LRU(300),
		seed,
		streamedFiles: new Set(seedRecords[torrent.infoHash]?.files ?? []),
	});
	keepTransferTotals(torrent, owner);
	logger.info(`Torrent added: ${torrent.name} (${torrent.infoHash})`);
	// Not every request ends up opening a stream (HEAD, 404, 416, aborts).
	scheduleRemoval(torrent);
}

export function registerStream(
	id: string,
	torrent: Torrent,
	file: TorrentFile,
) {
	const data = torrentData.get(torrent);
	if (!data) throw new Error("Torrent not registered");
	let stream = data.streams.get(id);
	if (!stream) {
		clearTimeout(data.removalTimeout);
		data.removalTimeout = undefined;
		data.unrequiredSince = undefined;
		stream = new TorrentStream(id, torrent);
		data.streams.set(id, stream);
		logger.info(`Stream started: ${torrent.name} (${id})`);
		if (getRuntimeConfig().config.storage.mode === "memory") {
			(torrent.store as TorrentStreamChunkStore).refreshCapacity(
				data.streams.size,
			);
		}
	}
	stream.files.set(file.path, file);
	if (!data.streamedFiles.has(file.path)) {
		data.streamedFiles.add(file.path);
		recordStreamedFile(torrent.infoHash, file.path);
	}
	return stream;
}

export function unregisterStream(id: string, torrent: Torrent) {
	const data = torrentData.get(torrent);
	if (!data) return;
	const stream = data.streams.get(id);
	if (!stream) return;
	clearTimeout(stream.timeout);
	data.streams.delete(id);
	logger.info(`Stream ended: ${torrent.name} (${id})`);
	if (getRuntimeConfig().config.storage.mode === "memory") {
		(torrent.store as TorrentStreamChunkStore).refreshCapacity(
			data.streams.size,
		);
	}
	if (data.streams.size === 0) {
		schedulePause(torrent);
		scheduleRemoval(torrent);
	}
}

export function schedulePause(torrent: Torrent) {
	const storage = getRuntimeConfig().config.storage;
	if (storage.mode !== "file") return;
	torrent._selections.clear();
	if (storage.idleDownload) {
		const streamed = getStreamedFiles(torrent);
		for (const file of torrent.files) {
			if (streamed.has(file.path)) file.select();
		}
	}
	torrent._updateSelections();
}

export function getStreams(torrent: Torrent) {
	return torrentData.get(torrent)?.streams.values().toArray() ?? [];
}

export function getTorrentData(torrent: Torrent) {
	return torrentData.get(torrent);
}

export function getTorrentProvider(torrent: Torrent) {
	return torrentData.get(torrent)?.provider;
}

/** The tracker a torrent was found on, if its provider named one. */
export function getTorrentTracker(torrent: Torrent) {
	return torrentData.get(torrent)?.tracker;
}

export function getStreamedFiles(torrent: Torrent) {
	return torrentData.get(torrent)?.streamedFiles ?? new Set<string>();
}

export function getHistoricalSpeeds(torrent: Torrent) {
	return (
		torrentData
			.get(torrent)
			?.speeds.map.entries()
			.map(([, { date, download, upload }]) => ({
				date,
				download,
				upload,
			}))
			.toArray() ?? []
	);
}

function runGarbageCollection(reason: string) {
	if (typeof global.gc !== "function") return;
	global.gc();
	logger.debug(`GC triggered: ${reason}`);
}
