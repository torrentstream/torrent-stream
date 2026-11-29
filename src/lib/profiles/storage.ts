import { randomBytes } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { deploymentConfig } from "@/lib/config/runtime";
import { logger } from "@/lib/logging/logger";
import {
	isProfileColor,
	isProfileId,
	type Profile,
	profileColors,
	type WatchState,
} from "./watch";

// profiles.json lists the profiles; profiles/<id>.json holds each one's watch
// state. Both are kept in memory and written whole, through a temporary file.

declare global {
	var profileList: Profile[] | undefined;
	var profileWatchStates: Map<string, WatchState> | undefined;
}

const profilesFile = join(deploymentConfig.configPath, "profiles.json");
const watchDirectory = join(deploymentConfig.configPath, "profiles");

if (!global.profileWatchStates) global.profileWatchStates = new Map();
const watchStates = global.profileWatchStates;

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

function loadProfiles(): Profile[] {
	const parsed = readJson(profilesFile) as { profiles?: unknown } | undefined;
	if (!Array.isArray(parsed?.profiles)) return [];
	return parsed.profiles.flatMap((value): Profile[] => {
		const { id, name, color } = (value ?? {}) as Record<string, unknown>;
		return isProfileId(id) && typeof name === "string" && name
			? [{ id, name, color: isProfileColor(color) ? color : profileColors[0] }]
			: [];
	});
}

function profiles() {
	global.profileList ??= loadProfiles();
	return global.profileList;
}

function saveProfiles() {
	writeJson(profilesFile, { profiles: profiles() });
}

export function listProfiles(): Profile[] {
	return profiles().map((profile) => ({ ...profile }));
}

export function getProfile(id: string) {
	return profiles().find((profile) => profile.id === id);
}

/** A new profile; its colour as the profile form chose it (checked). */
export function createProfile(name: string, color: string = profileColors[0]) {
	const profile: Profile = {
		id: randomBytes(4).toString("hex"),
		name,
		color,
	};
	profiles().push(profile);
	saveProfiles();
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
	saveProfiles();
	return { ...profile };
}

export function deleteProfile(id: string) {
	const list = profiles();
	const index = list.findIndex((profile) => profile.id === id);
	if (index < 0) return false;
	list.splice(index, 1);
	saveProfiles();
	watchStates.delete(id);
	rmSync(watchFile(id), { force: true });
	return true;
}

function watchFile(id: string) {
	return join(watchDirectory, `${id}.json`);
}

function loadWatchState(id: string): WatchState {
	const parsed = readJson(watchFile(id)) as Partial<WatchState> | undefined;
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

/** The profile's watch state, loaded on first use. Mutate it via `changeWatchState`. */
export function getWatchState(id: string): WatchState {
	let state = watchStates.get(id);
	if (!state) {
		state = loadWatchState(id);
		watchStates.set(id, state);
	}
	return state;
}

/** Changes the profile's watch state, and writes it. */
export function changeWatchState(
	id: string,
	change: (state: WatchState) => void,
) {
	const state = getWatchState(id);
	change(state);
	try {
		writeJson(watchFile(id), state);
	} catch (error) {
		logger.error(error, `Could not save watch state of profile ${id}`);
	}
}
