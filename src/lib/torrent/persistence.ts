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
import { deploymentConfig } from "@/lib/config/runtime";
import { logger } from "@/lib/logging/logger";
import { claimSeed, type SeedOwner, sameSeedOwner } from "./seed-owner";

/**
 * Counts what a torrent uploaded over every time it was added: the record's
 * total when it was added this time, and the torrent's own count from then.
 */
export interface UploadCounter {
	base: number;
	offset: number;
}

// What was downloaded is not kept: the torrent knows what its store holds.
interface SeedRecord {
	uploaded: number;
	addedAt: number;
	files: string[];
	provider?: string;
	/** The tracker account it is seeded for. */
	account?: string;
}

declare global {
	var seedRecordsMap: Record<string, SeedRecord> | undefined;
	var torrentShutdownHandlersRegistered: boolean | undefined;
}

const stateFile = join(deploymentConfig.configPath, "torrents.json");

let seedRecordsDirty = false;
let lastSeedFlush = 0;

export function metainfoFile(infoHash: string) {
	return join(deploymentConfig.configPath, `${infoHash}.torrent`);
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
		return Object.fromEntries(
			Object.entries(parsed).map(([infoHash, value]) => {
				const record =
					value && typeof value === "object"
						? (value as Record<string, unknown>)
						: {};
				return [
					infoHash,
					{
						uploaded: typeof record.uploaded === "number" ? record.uploaded : 0,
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

if (!global.seedRecordsMap) global.seedRecordsMap = loadSeedRecords();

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

if (!global.torrentShutdownHandlersRegistered) {
	global.torrentShutdownHandlersRegistered = true;
	const shutdown = () => {
		flushSeedRecords(true);
		process.exit(0);
	};
	process.once("SIGTERM", shutdown);
	process.once("SIGINT", shutdown);
}

export function getUploadedTotal(torrent: Torrent, counter: UploadCounter) {
	return counter.base + Math.max(0, torrent.uploaded - counter.offset);
}

export function updateSeedRecord(
	torrent: Torrent,
	counter: UploadCounter | undefined,
) {
	if (!counter) return;
	const record = seedRecords[torrent.infoHash];
	if (!record) return;
	const uploaded = getUploadedTotal(torrent, counter);
	if (record.uploaded === uploaded) return;
	record.uploaded = uploaded;
	seedRecordsDirty = true;
}

/**
 * Continues the upload count of a torrent whose seed record is `owner`'s,
 * whether or not it is seeded for now: it uploads while it streams either
 * way. Another account's uploads are not added to it.
 */
export function trackUploads(
	torrent: Torrent,
	owner: SeedOwner,
): UploadCounter | undefined {
	const record = seedRecords[torrent.infoHash];
	return record && sameSeedOwner(record, owner)
		? { base: record.uploaded, offset: torrent.uploaded }
		: undefined;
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
		// Starting over: the tracker counts this account from here, and its
		// seed requirement runs from now.
		seedRecords[torrent.infoHash] = {
			uploaded: 0,
			addedAt: Date.now(),
			files: record?.files ?? [],
			provider: owner.provider,
			account: owner.account,
		};
		seedRecordsDirty = true;
	}
	try {
		mkdirSync(deploymentConfig.configPath, { recursive: true });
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
