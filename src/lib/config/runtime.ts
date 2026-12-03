import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Language } from "../i18n";
import {
	getProfileSettings,
	listProfiles,
	saveProfileSettings,
} from "../profiles/storage";
import { deploymentConfig } from "./deployment";
import {
	createDefaultRuntimeConfig,
	parseRuntimeConfig,
	profileSettings,
	type RuntimeConfig,
	type ServerSettings,
	serverSettings,
} from "./schema";

const defaultProfileSettings = () =>
	profileSettings(createDefaultRuntimeConfig());

export interface RuntimeConfigSnapshot {
	config: RuntimeConfig;
	revision: string;
	warning?: string;
}

// config.json holds the server's settings; each profile's are in its own
// file (see `profiles/storage.ts`), the defaults if it has none.
type StoredConfig = ServerSettings;

interface StoredSnapshot {
	stored: StoredConfig;
	warning?: string;
}

declare global {
	var runtimeConfigStore: StoredSnapshot | undefined;
	var profileSettingsContext: AsyncLocalStorage<string> | undefined;
}

const configFile = join(deploymentConfig.configPath, "config.json");

// Of what one profile's settings page edits (the language is set from the
// profile picker): another profile's changes do not stop it from saving.
function revision({ language: _language, ...config }: RuntimeConfig) {
	return createHash("sha256").update(JSON.stringify(config)).digest("hex");
}

function persist(stored: StoredConfig) {
	mkdirSync(deploymentConfig.configPath, { recursive: true });
	const temporary = `${configFile}.${process.pid}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(stored, null, "\t")}\n`);
	renameSync(temporary, configFile);
}

function ensureStorageDirectory(config: ServerSettings) {
	if (config.storage.mode !== "file") return;
	if (!config.storage.path) throw new Error("Storage path cannot be empty");
	mkdirSync(config.storage.path, { recursive: true });
}

function parseStored(value: unknown): StoredConfig {
	return serverSettings(
		parseRuntimeConfig(value ?? {}, deploymentConfig.dataPath),
	);
}

function snapshot(stored: StoredConfig, warning?: string): StoredSnapshot {
	return { stored, warning };
}

function load(): StoredSnapshot {
	if (!existsSync(configFile)) {
		const stored = parseStored({});
		persist(stored);
		return snapshot(stored);
	}

	try {
		const raw = JSON.parse(readFileSync(configFile, "utf8"));
		const stored = parseStored(raw);
		ensureStorageDirectory(stored);
		if (JSON.stringify(raw) !== JSON.stringify(stored)) persist(stored);
		return snapshot(stored);
	} catch (error) {
		const suffix = new Date().toISOString().replace(/:/g, "-");
		const backup = join(
			deploymentConfig.configPath,
			`config.invalid-${suffix}.json`,
		);
		renameSync(configFile, backup);
		const stored = parseStored({});
		persist(stored);
		const message = error instanceof Error ? error.message : "Unknown error";
		return snapshot(
			stored,
			`Invalid configuration was moved to ${backup}: ${message}`,
		);
	}
}

if (!global.runtimeConfigStore) global.runtimeConfigStore = load();
if (!global.profileSettingsContext)
	global.profileSettingsContext = new AsyncLocalStorage();
const profileContext = global.profileSettingsContext;
const store = () => global.runtimeConfigStore as StoredSnapshot;

/** Runs `run` with `profileId`'s settings in effect for what it reads. */
export function withProfile<T>(profileId: string | undefined, run: () => T) {
	return profileId ? profileContext.run(profileId, run) : run();
}

/** The profile whose settings are in effect, if any. */
export function currentProfileId() {
	return profileContext.getStore();
}

/**
 * The settings in effect: the server's, with those of `profileId` (by
 * default the profile of the request being handled).
 */
export function getRuntimeConfig(
	profileId = currentProfileId(),
): RuntimeConfigSnapshot {
	const { stored, warning } = store();
	const profile =
		(profileId && getProfileSettings(profileId)) || defaultProfileSettings();
	const config = { ...profile, ...stored };
	return { config, revision: revision(config), warning };
}

/** Every profile with settings of its own, and those settings in effect. */
export function listProfileConfigs() {
	return listProfiles()
		.filter((profile) => getProfileSettings(profile.id))
		.map((profile) => ({
			profileId: profile.id,
			config: getRuntimeConfig(profile.id).config,
		}));
}

function save(stored: StoredConfig) {
	persist(stored);
	global.runtimeConfigStore = snapshot(stored);
}

/**
 * Saves settings as the settings page edits them: the server's, and the
 * current profile's.
 */
export function saveRuntimeConfig(value: unknown, expectedRevision: string) {
	if (getRuntimeConfig().revision !== expectedRevision) {
		throw new Error(
			"Configuration changed in another tab. Reload before saving again.",
		);
	}
	const config = parseRuntimeConfig(value, deploymentConfig.dataPath);
	const server = serverSettings(config);
	ensureStorageDirectory(server);
	const profileId = currentProfileId();
	// The profile's file first, then config.json; if that fails, the profile
	// gets its settings back, so a save is all or nothing.
	const previous = profileId ? getProfileSettings(profileId) : undefined;
	if (profileId) {
		// The language stays as the profile picker set it.
		const language = previous?.language ?? "en";
		saveProfileSettings(profileId, { ...profileSettings(config), language });
	}
	try {
		save(server);
	} catch (error) {
		if (profileId) saveProfileSettings(profileId, previous);
		throw error;
	}
	return getRuntimeConfig();
}

/** Sets a profile's interface language, its other settings as they are. */
export function saveProfileLanguage(profileId: string, language: Language) {
	const settings = getProfileSettings(profileId) ?? defaultProfileSettings();
	saveProfileSettings(profileId, { ...settings, language });
}
