import { randomBytes } from "node:crypto";
import {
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
import {
	isProfileColor,
	isProfileId,
	type Profile,
	profileColors,
	type WatchState,
} from "./watch";

// profiles/<id>.json holds a profile: its name and colour, its settings, its
// Trakt login and its watch state. Profiles are kept in memory and each
// written whole, through a temporary file.

/** A profile's Trakt login. Its tokens are encrypted in the file. */
export interface TraktLogin {
	username: string;
	accessToken: string;
	refreshToken: string;
	/** When the access token runs out, in milliseconds. */
	expiresAt: number;
	/** Trakt no longer takes it: the profile has to log in again. */
	expired?: boolean;
	/** Trakt's last activities as of the last sync, by what they are of. */
	activities?: Record<string, string>;
	/** When Trakt's history was last checked, in milliseconds. */
	syncedAt?: number;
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
			activities: Object.fromEntries(
				Object.entries(
					login.activities && typeof login.activities === "object"
						? login.activities
						: {},
				).filter(([, at]) => typeof at === "string"),
			),
			syncedAt: typeof login.syncedAt === "number" ? login.syncedAt : undefined,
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
			watch: parseWatchState(parsed),
		});
	}
	return stored;
}

function profiles() {
	global.storedProfiles ??= loadProfiles();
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

/** Changes the profile's watch state, and writes it. */
export function changeWatchState(
	id: string,
	change: (state: WatchState) => void,
) {
	const stored = profiles().get(id);
	if (!stored) return;
	change(stored.watch);
	try {
		saveProfile(id);
	} catch (error) {
		logger.error(error, `Could not save watch state of profile ${id}`);
	}
}
