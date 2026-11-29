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
import { loadEnvConfig } from "@next/env";
import { parseEnum } from "../enum";
import type { Language } from "../i18n";
import { LogLevel } from "../logging/level";
import {
	createDefaultRuntimeConfig,
	type ProfileSettings,
	parseRuntimeConfig,
	profileSettings,
	type RuntimeConfig,
	type ServerSettings,
	serverSettings,
} from "./schema";

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

export const deploymentConfig = {
	port: Number(process.env.PORT) || 3000,
	// 0 lets the system pick a free port on every start.
	torrentPort: Number(process.env.TORRENT_PORT) || 0,
	dev: process.env.NODE_ENV !== "production",
	logLevel: parseEnum(LogLevel, process.env.LOG_LEVEL, LogLevel.Info),
	encryptionKey: process.env.ENCRYPTION_KEY || "torrent_stream_default_key",
	configPath: process.env.CONFIG_PATH || "/config",
};

export interface RuntimeConfigSnapshot {
	config: RuntimeConfig;
	revision: string;
	warning?: string;
}

// config.json holds the server's settings, and each profile's under
// `profiles`; a profile without any uses the defaults.
interface StoredConfig extends ServerSettings {
	profiles: Record<string, ProfileSettings>;
}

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
	const root = (value ?? {}) as Record<string, unknown>;
	const profiles =
		root.profiles && typeof root.profiles === "object"
			? Object.entries(root.profiles as Record<string, unknown>)
			: [];
	return {
		...serverSettings(parseRuntimeConfig(root)),
		profiles: Object.fromEntries(
			profiles.map(([id, settings]) => [
				id,
				profileSettings(parseRuntimeConfig(settings)),
			]),
		),
	};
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
	const { profiles: _profiles, ...server } = stored;
	const profile =
		(profileId && stored.profiles[profileId]) ||
		profileSettings(createDefaultRuntimeConfig());
	const config = { ...profile, ...server };
	return { config, revision: revision(config), warning };
}

/** Every profile with settings of its own, and those settings in effect. */
export function listProfileConfigs() {
	return Object.keys(store().stored.profiles).map((profileId) => ({
		profileId,
		config: getRuntimeConfig(profileId).config,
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
	const current = store();
	if (getRuntimeConfig().revision !== expectedRevision) {
		throw new Error(
			"Configuration changed in another tab. Reload before saving again.",
		);
	}
	const config = parseRuntimeConfig(value);
	const server = serverSettings(config);
	ensureStorageDirectory(server);
	const profileId = currentProfileId();
	// The language stays as the profile picker set it.
	const language =
		(profileId && current.stored.profiles[profileId]?.language) || "en";
	save({
		...server,
		profiles: profileId
			? {
					...current.stored.profiles,
					[profileId]: { ...profileSettings(config), language },
				}
			: current.stored.profiles,
	});
	return getRuntimeConfig();
}

/** Sets a profile's interface language, its other settings as they are. */
export function saveProfileLanguage(profileId: string, language: Language) {
	const { stored } = store();
	const settings =
		stored.profiles[profileId] ?? profileSettings(createDefaultRuntimeConfig());
	save({
		...stored,
		profiles: { ...stored.profiles, [profileId]: { ...settings, language } },
	});
}

/** Forgets the settings of a deleted profile. */
export function removeProfileSettings(profileId: string) {
	const { stored } = store();
	if (!stored.profiles[profileId]) return;
	const { [profileId]: _removed, ...profiles } = stored.profiles;
	save({ ...stored, profiles });
}
