import { randomBytes } from "node:crypto";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { deploymentConfig } from "@/lib/config/deployment";
import {
	type ProfileSettings,
	parseRuntimeConfig,
	profileSettings,
} from "@/lib/config/schema";
import { decryptText, encryptText } from "@/lib/encryption";
import { logger } from "@/lib/logging/logger";
import { type HistoryChange, parseHistoryChange } from "@/lib/trakt/changes";
import {
	isProfileColor,
	isProfileId,
	type Profile,
	profileColors,
	type WatchState,
} from "./watch";

// profiles/<id>.json holds a profile: its name and colour, its settings, its
// Trakt login and its watch state. Profiles are kept in memory and each
// written whole, through a temporary file; changes to the watch state go to
// a log beside it in between (see `logChanges`).

/** A profile's Trakt login. Its tokens are encrypted in the file. */
export interface TraktLogin {
	username: string;
	accessToken: string;
	refreshToken: string;
	/** When the access token runs out, in milliseconds. */
	expiresAt: number;
	/** Trakt no longer takes it: the profile has to log in again. */
	expired?: boolean;
	/** Hand changes to the history Trakt has not taken yet, oldest first. */
	pending?: HistoryChange[];
	/** Trakt's lists as last read, by name: what leaves one was deleted. */
	lists?: Partial<Record<string, TraktList>>;
}

/** One of Trakt's lists as last read. */
export interface TraktList {
	/** When it last changed on Trakt, as Trakt says. */
	activity?: string;
	/** When it was read, in milliseconds. */
	at: number;
	/** What it had, as watch state keys. */
	keys: string[];
}

function parseTraktLists(value: unknown) {
	if (!value || typeof value !== "object") return undefined;
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>).flatMap(([name, list]) => {
			const { activity, at, keys } = (list ?? {}) as Record<string, unknown>;
			return typeof at === "number" &&
				Array.isArray(keys) &&
				keys.every((key) => typeof key === "string")
				? [
						[
							name,
							{
								activity: typeof activity === "string" ? activity : undefined,
								at,
								keys: keys as string[],
							},
						],
					]
				: [];
		}),
	);
}

interface StoredProfile {
	profile: Profile;
	/** Its own settings; without them it uses the defaults. */
	settings?: ProfileSettings;
	trakt?: TraktLogin;
	watch: WatchState;
}

const encryptedFields = ["accessToken", "refreshToken"] as const;

/** A Trakt login as the file has it, or undefined when it does not read. */
function parseTraktLogin(value: unknown): TraktLogin | undefined {
	if (!value || typeof value !== "object") return undefined;
	const login = value as Record<string, unknown>;
	if (
		typeof login.username !== "string" ||
		typeof login.expiresAt !== "number" ||
		!encryptedFields.every((field) => typeof login[field] === "string")
	)
		return undefined;
	try {
		return {
			username: login.username,
			// Unreadable with another encryption key: it has to be made again.
			accessToken: decryptText(login.accessToken as string),
			refreshToken: decryptText(login.refreshToken as string),
			expiresAt: login.expiresAt,
			expired: login.expired === true || undefined,
			// `seen`: what the first version of this called it.
			lists: parseTraktLists(login.lists ?? login.seen),
			pending: Array.isArray(login.pending)
				? login.pending.flatMap((change) => parseHistoryChange(change) ?? [])
				: undefined,
		};
	} catch {
		return undefined;
	}
}

const storedTraktLogin = (login: TraktLogin | undefined) =>
	login && {
		...login,
		accessToken: encryptText(login.accessToken),
		refreshToken: encryptText(login.refreshToken),
	};

declare global {
	var storedProfiles: Map<string, StoredProfile> | undefined;
}

const profileDirectory = join(deploymentConfig.configPath, "profiles");

function writeJson(file: string, value: unknown) {
	mkdirSync(join(file, ".."), { recursive: true });
	const temporary = `${file}.${process.pid}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(value, null, "\t")}\n`);
	renameSync(temporary, file);
}

/** Parses a JSON file; an unreadable one is set aside and treated as missing. */
function readJson(file: string): unknown {
	if (!existsSync(file)) return undefined;
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		logger.error(error, `Unreadable ${file}, starting over`);
		try {
			renameSync(file, `${file}.${Date.now()}.broken`);
		} catch {
			/* Keep running with an empty state. */
		}
		return undefined;
	}
}

const profileFile = (id: string) => join(profileDirectory, `${id}.json`);
const logFile = (id: string) => join(profileDirectory, `${id}.log.jsonl`);

// Watch changes are appended to profiles/<id>.log.jsonl, one line each,
// instead of writing the whole file: a progress report every few seconds
// adds a line, not the whole history. Each line has the whole new value of an
// entry or title (null when it was removed), as the file would have it. The
// log is folded into the file when the profile loads, when it grows past
// these, and with any write of the whole file.
const maxLogLines = 1000;
const maxLogBytes = 512 * 1024;

type LogLine =
	| { entry: string; value: WatchState["entries"][string] | null }
	| { title: string; value: WatchState["titles"][string] | null };

/**
 * The entries and titles `after` changed, by what `before` had: changes
 * replace values, never change them in place, so an unchanged one is the
 * same object.
 */
export function changedLines(before: WatchState, after: WatchState) {
	const lines: LogLine[] = [];
	for (const [key, value] of Object.entries(after.entries))
		if (before.entries[key] !== value) lines.push({ entry: key, value });
	for (const key of Object.keys(before.entries))
		if (!Object.hasOwn(after.entries, key))
			lines.push({ entry: key, value: null });
	for (const [key, value] of Object.entries(after.titles))
		if (before.titles[key] !== value) lines.push({ title: key, value });
	for (const key of Object.keys(before.titles))
		if (!Object.hasOwn(after.titles, key))
			lines.push({ title: key, value: null });
	return lines;
}

/** Applies a log line to `state`; whether it read as one. */
function applyLogLine(state: WatchState, line: unknown) {
	if (!line || typeof line !== "object") return false;
	const { entry, title, value } = line as Record<string, unknown>;
	const [map, key] =
		typeof entry === "string"
			? [state.entries as Record<string, unknown>, entry]
			: typeof title === "string"
				? [state.titles as Record<string, unknown>, title]
				: [];
	if (!map || key === undefined) return false;
	if (value === null) delete map[key];
	else if (value && typeof value === "object") map[key] = value;
	else return false;
	return true;
}

/**
 * Applies the profile's log, if it has one; whether it had. A line that does
 * not read (cut short when the server stopped) is left out.
 */
function replayLog(id: string, state: WatchState) {
	const file = logFile(id);
	if (!existsSync(file)) return false;
	for (const text of readFileSync(file, "utf8").split("\n")) {
		if (!text.trim()) continue;
		try {
			if (!applyLogLine(state, JSON.parse(text)))
				logger.warn(`Skipped a line of ${file}`);
		} catch {
			logger.warn(`Skipped an unreadable line of ${file}`);
		}
	}
	return true;
}

declare global {
	var profileLogSizes:
		| Map<string, { lines: number; bytes: number }>
		| undefined;
}
global.profileLogSizes ??= new Map();
const logSizes = global.profileLogSizes;

function parseWatchState(parsed: Partial<WatchState> | undefined): WatchState {
	const isObject = (value: unknown): value is Record<string, never> =>
		Boolean(value) && typeof value === "object" && !Array.isArray(value);
	// A hand-edited file keeps what still reads as titles and entries.
	const objects = (value: unknown) =>
		isObject(value)
			? Object.fromEntries(
					Object.entries(value).filter(([, item]) => isObject(item)),
				)
			: {};
	const entries = objects(parsed?.entries) as WatchState["entries"];
	// Entries watched before dates were kept: the last change is the best guess.
	for (const entry of Object.values(entries))
		if (entry.watched && entry.watchedAt === undefined)
			entry.watchedAt = entry.updatedAt;
	return { titles: objects(parsed?.titles), entries };
}

/** Every profile file with a name; others are not profiles. */
/** Profiles whose log is folded into their file once they are loaded. */
const compact: string[] = [];

function loadProfiles() {
	const stored = new Map<string, StoredProfile>();
	if (!existsSync(profileDirectory)) return stored;
	for (const file of readdirSync(profileDirectory)) {
		const id = file.replace(/\.json$/, "");
		if (id === file || !isProfileId(id)) continue;
		const parsed = readJson(profileFile(id)) as
			| (Partial<WatchState> & {
					name?: unknown;
					color?: unknown;
					settings?: unknown;
					trakt?: unknown;
			  })
			| undefined;
		if (typeof parsed?.name !== "string" || !parsed.name) continue;
		const watch = parseWatchState(parsed);
		const logged = replayLog(id, watch);
		stored.set(id, {
			profile: {
				id,
				name: parsed.name,
				color: isProfileColor(parsed.color) ? parsed.color : profileColors[0],
			},
			settings:
				parsed.settings && typeof parsed.settings === "object"
					? profileSettings(parseRuntimeConfig(parsed.settings))
					: undefined,
			trakt: parseTraktLogin(parsed.trakt),
			watch,
		});
		if (logged) compact.push(id);
	}
	return stored;
}

function profiles() {
	if (!global.storedProfiles) {
		global.storedProfiles = loadProfiles();
		for (const id of compact.splice(0)) {
			try {
				saveProfile(id);
			} catch (error) {
				logger.error(error, `Could not fold the log of profile ${id}`);
			}
		}
	}
	return global.storedProfiles;
}

function saveProfile(id: string) {
	const stored = profiles().get(id);
	if (!stored) return;
	const { profile, settings, trakt, watch } = stored;
	writeJson(profileFile(id), {
		name: profile.name,
		color: profile.color,
		settings,
		trakt: storedTraktLogin(trakt),
		...watch,
	});
	// Written after the file: a log left behind by a crash between the two
	// only sets again what the file has.
	rmSync(logFile(id), { force: true });
	logSizes.delete(id);
}

/** Appends watch changes to the profile's log, or folds it in once it is long. */
function logChanges(id: string, lines: LogLine[]) {
	const text = lines.map((line) => `${JSON.stringify(line)}\n`).join("");
	const bytes = Buffer.byteLength(text);
	const size = logSizes.get(id) ?? { lines: 0, bytes: 0 };
	if (
		size.lines + lines.length > maxLogLines ||
		size.bytes + bytes > maxLogBytes
	) {
		saveProfile(id);
		return;
	}
	mkdirSync(profileDirectory, { recursive: true });
	appendFileSync(logFile(id), text);
	logSizes.set(id, {
		lines: size.lines + lines.length,
		bytes: size.bytes + bytes,
	});
}

/** The profiles, by name. */
export function listProfiles(): Profile[] {
	return [...profiles().values()]
		.map(({ profile }) => ({ ...profile }))
		.sort((a, b) =>
			a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
		);
}

export function getProfile(id: string) {
	return profiles().get(id)?.profile;
}

/** A new profile; its colour as the profile form chose it (checked). */
export function createProfile(name: string, color: string = profileColors[0]) {
	const profile: Profile = {
		id: randomBytes(4).toString("hex"),
		name,
		color,
	};
	profiles().set(profile.id, { profile, watch: { titles: {}, entries: {} } });
	saveProfile(profile.id);
	return { ...profile };
}

export function updateProfile(
	id: string,
	changes: { name?: string; color?: string },
) {
	const profile = getProfile(id);
	if (!profile) return undefined;
	if (changes.name) profile.name = changes.name;
	if (changes.color) profile.color = changes.color;
	saveProfile(id);
	return { ...profile };
}

export function deleteProfile(id: string) {
	if (!profiles().delete(id)) return false;
	rmSync(profileFile(id), { force: true });
	rmSync(logFile(id), { force: true });
	logSizes.delete(id);
	return true;
}

/** The profile's own settings, if it has any. */
export function getProfileSettings(id: string) {
	return profiles().get(id)?.settings;
}

/**
 * Sets the profile's own settings, or with none, back to the defaults. Throws
 * when they cannot be written, and keeps the ones it had.
 */
export function saveProfileSettings(
	id: string,
	settings: ProfileSettings | undefined,
) {
	const stored = profiles().get(id);
	if (!stored) return;
	const previous = stored.settings;
	stored.settings = settings;
	try {
		saveProfile(id);
	} catch (error) {
		stored.settings = previous;
		throw error;
	}
}

/** The profile's Trakt login, if it has one. */
export function getTraktLogin(id: string) {
	const login = profiles().get(id)?.trakt;
	return login && { ...login };
}

/** Sets or, with none, removes the profile's Trakt login. Throws when it cannot be written. */
export function saveTraktLogin(id: string, login: TraktLogin | undefined) {
	const stored = profiles().get(id);
	if (!stored) return;
	const previous = stored.trakt;
	stored.trakt = login && { ...login };
	try {
		saveProfile(id);
	} catch (error) {
		stored.trakt = previous;
		throw error;
	}
}

/** The profile's watch state. Mutate it via `changeWatchState`. */
export function getWatchState(id: string): WatchState {
	return profiles().get(id)?.watch ?? { titles: {}, entries: {} };
}

/**
 * Changes the profile's watch state, and writes it. `change` replaces the
 * entries and titles it changes rather than changing them in place: only
 * replaced ones are written.
 */
export function changeWatchState(
	id: string,
	change: (state: WatchState) => void,
) {
	const stored = profiles().get(id);
	if (!stored) return;
	const before: WatchState = {
		entries: { ...stored.watch.entries },
		titles: { ...stored.watch.titles },
	};
	change(stored.watch);
	const lines = changedLines(before, stored.watch);
	if (!lines.length) return;
	try {
		logChanges(id, lines);
	} catch (error) {
		logger.error(error, `Could not save watch state of profile ${id}`);
	}
}
