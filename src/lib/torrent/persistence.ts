import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Torrent } from "webtorrent";
import { deploymentConfig } from "@/lib/config/deployment";
import { logger } from "@/lib/logging/logger";
import { claimSeed, type SeedOwner, sameSeedOwner } from "./seed-owner";
import type { TransferTotals } from "./transfer-count";

interface SeedRecord extends TransferTotals {
	addedAt: number;
	files: string[];
	provider?: string;
	/** The tracker account it is seeded for. */
	account?: string;
}

declare global {
	var seedRecordsMap: Record<string, SeedRecord> | undefined;
}

const stateFile = join(deploymentConfig.configPath, "torrents.json");

let seedRecordsDirty = false;
let lastSeedFlush = 0;

// The torrent file of each seed record, to resume seeding with.
const metainfoDirectory = join(deploymentConfig.configPath, "torrents");

export function metainfoFile(infoHash: string) {
	return join(metainfoDirectory, `${infoHash}.torrent`);
}

function loadSeedRecords(): Record<string, SeedRecord> {
	if (!existsSync(stateFile)) return {};
	try {
		const loadedAt = Date.now();
		const parsed = JSON.parse(readFileSync(stateFile, "utf8"));
		if (
			typeof parsed !== "object" ||
			parsed === null ||
			Array.isArray(parsed)
		) {
			throw new Error("Seed state is not an object");
		}
		const count = (field: unknown) =>
			typeof field === "number" && field >= 0 ? field : 0;
		return Object.fromEntries(
			Object.entries(parsed).map(([infoHash, value]) => {
				const record =
					value && typeof value === "object"
						? (value as Record<string, unknown>)
						: {};
				return [
					infoHash,
					{
						uploaded: count(record.uploaded),
						downloaded: count(record.downloaded),
						addedAt:
							typeof record.addedAt === "number" &&
							Number.isFinite(record.addedAt)
								? record.addedAt
								: loadedAt,
						files: Array.isArray(record.files)
							? record.files.filter(
									(file): file is string => typeof file === "string",
								)
							: [],
						provider:
							typeof record.provider === "string" ? record.provider : undefined,
						account:
							typeof record.account === "string" ? record.account : undefined,
					},
				];
			}),
		);
	} catch (error) {
		logger.error(error);
		const backup = `${stateFile}.invalid-${Date.now()}`;
		logger.warn(`Seed state is corrupted, moving it to ${backup}`);
		try {
			renameSync(stateFile, backup);
		} catch (renameError) {
			logger.error(renameError);
		}
		return {};
	}
}

/** Moves torrent files kept next to config.json into their own folder. */
function moveMetainfoFiles(records: Record<string, SeedRecord>) {
	for (const infoHash of Object.keys(records)) {
		const old = join(deploymentConfig.configPath, `${infoHash}.torrent`);
		if (!existsSync(old) || existsSync(metainfoFile(infoHash))) continue;
		try {
			mkdirSync(metainfoDirectory, { recursive: true });
			renameSync(old, metainfoFile(infoHash));
		} catch (error) {
			logger.error(error);
		}
	}
}

if (!global.seedRecordsMap) {
	global.seedRecordsMap = loadSeedRecords();
	moveMetainfoFiles(global.seedRecordsMap);
}

export const seedRecords = global.seedRecordsMap;

export function flushSeedRecords(force = false) {
	if (!seedRecordsDirty) return;
	if (!force && Date.now() - lastSeedFlush < 5 * 1000) return;
	lastSeedFlush = Date.now();
	try {
		mkdirSync(deploymentConfig.configPath, { recursive: true });
		writeFileSync(`${stateFile}.tmp`, JSON.stringify(seedRecords, null, "\t"));
		renameSync(`${stateFile}.tmp`, stateFile);
		seedRecordsDirty = false;
	} catch (error) {
		logger.error(error);
	}
}

/**
 * Makes the seed record of a torrent `owner`'s, whose torrent file is the one
 * loaded, and keeps that file to resume with. Returns whether it is theirs:
 * not while the account that has it still seeds (see `claimSeed`).
 */
export function claimSeedRecord(
	torrent: Torrent,
	owner: SeedOwner,
	seedsFor: (owner: SeedOwner) => boolean,
) {
	const record = seedRecords[torrent.infoHash];
	const claim = claimSeed(record, owner, seedsFor);
	if (claim === "refused") return false;
	if (claim === "new" || claim === "takeover") {
		if (record)
			logger.info(
				`Seeding taken over by ${owner.account} from ${record.account}: ${torrent.name} (${torrent.infoHash})`,
			);
		// Its seed requirement runs from now, and the tracker counts this
		// account from here.
		seedRecords[torrent.infoHash] = {
			uploaded: 0,
			downloaded: 0,
			addedAt: Date.now(),
			files: record?.files ?? [],
			provider: owner.provider,
			account: owner.account,
		};
		seedRecordsDirty = true;
	}
	try {
		mkdirSync(metainfoDirectory, { recursive: true });
		// The previous owner's file announces to their tracker address.
		if (claim === "takeover" || !existsSync(metainfoFile(torrent.infoHash))) {
			writeFileSync(metainfoFile(torrent.infoHash), torrent.torrentFile);
		}
	} catch (error) {
		logger.error(error);
	}
	flushSeedRecords(true);
	return true;
}

/** What `owner`'s tracker has of a torrent, while its seed record is theirs. */
export function getSeedTotals(infoHash: string, owner: SeedOwner) {
	const record = seedRecords[infoHash];
	return record && sameSeedOwner(record, owner)
		? { uploaded: record.uploaded, downloaded: record.downloaded }
		: undefined;
}

/** Keeps them at once, so that a crash cannot leave them behind the tracker. */
export function saveSeedTotals(
	infoHash: string,
	owner: SeedOwner,
	totals: TransferTotals,
) {
	const record = seedRecords[infoHash];
	if (!record || !sameSeedOwner(record, owner)) return;
	record.uploaded = totals.uploaded;
	record.downloaded = totals.downloaded;
	seedRecordsDirty = true;
	flushSeedRecords(true);
}

export function recordStreamedFile(infoHash: string, filePath: string) {
	const record = seedRecords[infoHash];
	if (!record || record.files.includes(filePath)) return;
	record.files.push(filePath);
	seedRecordsDirty = true;
	flushSeedRecords(true);
}

export function dropSeedRecord(infoHash: string) {
	delete seedRecords[infoHash];
	seedRecordsDirty = true;
	try {
		if (existsSync(metainfoFile(infoHash))) unlinkSync(metainfoFile(infoHash));
	} catch (error) {
		logger.error(error);
	}
	flushSeedRecords(true);
}
