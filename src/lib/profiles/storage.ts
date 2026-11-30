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
import { logger } from "@/lib/logging/logger";
import {
	isProfileColor,
	isProfileId,
	type Profile,
	profileColors,
	type WatchState,
} from "./watch";

// profiles/<id>.json holds a profile: its name and colour, its settings and
// its watch state. Profiles are kept in memory and each written whole,
// through a temporary file.

interface StoredProfile {
	profile: Profile;
	/** Its own settings; without them it uses the defaults. */
	settings?: ProfileSettings;
	watch: WatchState;
}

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
	return {
		titles: objects(parsed?.titles),
		entries: objects(parsed?.entries),
	};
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
	const { profile, settings, watch } = stored;
	writeJson(profileFile(id), {
		name: profile.name,
		color: profile.color,
		settings,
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
