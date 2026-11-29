import { listProfileConfigs } from "@/lib/config/runtime";
import {
	type ProviderId,
	providerIds,
	type RuntimeConfig,
} from "@/lib/config/schema";

/** A tracker login, as one or more profiles use it. */
export interface TrackerAccount {
	provider: ProviderId;
	username: string;
	password: string;
	/** A profile that uses it, whose other settings apply to its requests. */
	profileId: string;
}

/** The login a profile searches a tracker with, for trackers with one. */
export function trackerAccount(config: RuntimeConfig, provider: string) {
	const settings = config.providers[provider as ProviderId];
	return settings && "username" in settings && settings.username
		? { username: settings.username, password: settings.password }
		: undefined;
}

/**
 * The logins torrents are seeded for: those of every profile that has a
 * tracker with seeding on, each once however many profiles share it. A
 * username with another password is another login: a profile left with an
 * old one does not stand in for the others.
 */
export function seedingAccounts() {
	const accounts = new Map<string, TrackerAccount>();
	for (const { profileId, config } of listProfileConfigs()) {
		for (const provider of providerIds) {
			const settings = config.providers[provider];
			if (!settings.enabled || !("seeding" in settings) || !settings.seeding)
				continue;
			const login = trackerAccount(config, provider);
			if (!login?.password) continue;
			const key = JSON.stringify([provider, login.username, login.password]);
			if (!accounts.has(key))
				accounts.set(key, { provider, ...login, profileId });
		}
	}
	return [...accounts.values()];
}
