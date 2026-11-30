import { readFileSync } from "node:fs";
import type { Torrent } from "webtorrent";
import { getRuntimeConfig, withProfile } from "@/lib/config/runtime";
import { logger } from "@/lib/logging/logger";
import { seedingAccounts, type TrackerAccount } from "@/lib/search/accounts";
import { getProvider } from "@/lib/search/provider-registry";
import {
	recordSeedCheck,
	recordSeedCheckFailure,
} from "@/lib/search/provider-status";
import { getTorrentClient } from "./clients";
import {
	dropSeedRecord,
	flushSeedRecords,
	metainfoFile,
	seedRecords,
} from "./persistence";
import {
	decideSeedRemoval,
	normalizeRequiredNames,
	seedRequirementCheckInterval,
} from "./seed-requirements";
import {
	destroyTorrentInternal,
	getTorrentData,
	isSeedingEnabled,
	registerTorrent,
	schedulePause,
} from "./streams";
import { announceOpts, trackTransfer } from "./transfer";

declare global {
	var seedRequirementInterval: NodeJS.Timeout | undefined;
}

/**
 * Asks the tracker what `account` still has to seed, and removes the
 * torrents found with it that are no longer required.
 */
async function checkAccountSeedRequirements(account: TrackerAccount) {
	const provider = getProvider(account.provider);
	if (!provider) return;
	let requiredNames: string[];
	try {
		requiredNames = normalizeRequiredNames(
			await provider.getSeedRequirements(account),
		);
	} catch (error) {
		logger.error(error);
		recordSeedCheckFailure(account, error);
		return;
	}
	if (!isSeedingEnabled(account.provider, account.username)) return;

	// An empty list is a real answer: providers throw when the page they got
	// is not the tracker's list (layout change, maintenance page, bot
	// challenge), and removal still needs a second, confirming check.

	const now = Date.now();
	const removable: Torrent[] = [];
	for (const torrent of getTorrentClient().torrents) {
		const data = getTorrentData(torrent);
		const seedRecord = seedRecords[torrent.infoHash];
		if (
			data?.provider !== account.provider ||
			data.account !== account.username ||
			!data.seed ||
			!seedRecord
		)
			continue;

		const { remove, unrequiredSince } = decideSeedRemoval(
			{
				name: torrent.name,
				addedAt: seedRecord.addedAt,
				streaming: data.streams.size > 0,
				unrequiredSince: data.unrequiredSince,
			},
			requiredNames,
			now,
		);
		data.unrequiredSince = unrequiredSince;
		if (remove) removable.push(torrent);
	}

	await Promise.all(
		removable.map(async (torrent) => {
			logger.debug(
				`Tracker no longer requires seeding, removing torrent: ${torrent.name} (${torrent.infoHash})`,
			);
			await destroyTorrentInternal(torrent);
		}),
	);
	recordSeedCheck(account, {
		outcome: "checked",
		required: requiredNames.length,
		removed: removable.length,
	});
}

/** One check per login, however many profiles share it. */
async function checkSeedRequirements() {
	if (getRuntimeConfig().config.storage.mode !== "file") return;
	await Promise.all(
		seedingAccounts().map((account) =>
			// With the settings (request timeout) of a profile that uses it.
			withProfile(account.profileId, () =>
				checkAccountSeedRequirements(account),
			),
		),
	);
}

function stopSeedRequirementInterval() {
	clearInterval(global.seedRequirementInterval);
	global.seedRequirementInterval = undefined;
}

function startSeedRequirementInterval() {
	stopSeedRequirementInterval();
	if (getRuntimeConfig().config.storage.mode !== "file") return;
	global.seedRequirementInterval = setInterval(() => {
		void checkSeedRequirements();
	}, seedRequirementCheckInterval);
}

export async function resumeSeedingTorrents() {
	stopSeedRequirementInterval();
	if (getRuntimeConfig().config.storage.mode !== "file") return;

	const torrentClient = getTorrentClient();
	const resumed: Promise<void>[] = [];
	for (const infoHash of Object.keys(seedRecords)) {
		const record = seedRecords[infoHash];
		if (!isSeedingEnabled(record.provider, record.account)) continue;
		if (await torrentClient.get(infoHash)) continue;

		let metainfo: Buffer;
		try {
			metainfo = readFileSync(metainfoFile(infoHash));
		} catch {
			logger.warn(`Missing metainfo, dropping seed record: ${infoHash}`);
			dropSeedRecord(infoHash);
			continue;
		}

		resumed.push(
			new Promise((resolve) => {
				let timeout: NodeJS.Timeout;
				const done = () => {
					clearTimeout(timeout);
					resolve();
				};
				timeout = setTimeout(
					done,
					getRuntimeConfig().config.torrent.addTimeout,
				);
				const torrent = torrentClient.add(
					metainfo,
					{
						path: getRuntimeConfig().config.storage.path,
						destroyStoreOnDestroy: true,
						deselect: true,
						getAnnounceOpts: announceOpts,
					},
					(torrent) => {
						registerTorrent(
							torrent,
							record.provider,
							undefined,
							record.account,
						);
						schedulePause(torrent);
						logger.info(
							`Seeding resumed: ${torrent.name} (${torrent.infoHash})`,
						);
						done();
					},
				);
				trackTransfer(torrent);
				torrent.once("error", () => {
					logger.warn(`Resume failed, preserving seed record: ${infoHash}`);
					done();
				});
			}),
		);
	}

	await Promise.all(resumed);
	await checkSeedRequirements();
	startSeedRequirementInterval();
	flushSeedRecords(true);
}
