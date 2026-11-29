import { currentProfileId, getRuntimeConfig } from "@/lib/config/runtime";
import { type ProviderId, providerIds } from "@/lib/config/schema";
import { type TrackerAccount, trackerAccount } from "./accounts";

export interface ProviderSearchStatus {
	at: number;
	ok: boolean;
	/** Number of results returned by a successful search. */
	results?: number;
	/** Error message of a failed search or login. */
	message?: string;
}

export type SeedCheckOutcome =
	/** The tracker's list was read and applied. */
	| "checked"
	/** The tracker could not be read. */
	| "failed";

export interface ProviderSeedCheckStatus {
	at: number;
	outcome: SeedCheckOutcome;
	/** Torrents the tracker still requires seeding for. */
	required?: number;
	/** Torrents removed because the tracker no longer requires them. */
	removed?: number;
	/** Error message of a failed check. */
	message?: string;
}

export interface ProviderStatus {
	search?: ProviderSearchStatus;
	seedCheck?: ProviderSeedCheckStatus;
}

declare global {
	var providerSearchStatuses: Map<string, ProviderSearchStatus> | undefined;
	var providerSeedCheckStatuses:
		| Map<string, ProviderSeedCheckStatus>
		| undefined;
}

// Searches go by profile, seed checks by tracker account.
if (!global.providerSearchStatuses) global.providerSearchStatuses = new Map();
if (!global.providerSeedCheckStatuses)
	global.providerSeedCheckStatuses = new Map();
const searches = global.providerSearchStatuses;
const seedChecks = global.providerSeedCheckStatuses;

const searchKey = (id: string) => JSON.stringify([currentProfileId(), id]);
const accountKey = (id: string, username: string, password: string) =>
	JSON.stringify([id, username, password]);

function errorMessage(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

export function recordSearchSuccess(id: ProviderId, results: number) {
	searches.set(searchKey(id), { at: Date.now(), ok: true, results });
}

export function recordSearchFailure(id: ProviderId, error: unknown) {
	searches.set(searchKey(id), {
		at: Date.now(),
		ok: false,
		message: errorMessage(error),
	});
}

export function recordSeedCheck(
	{ provider, username, password }: TrackerAccount,
	status: Omit<ProviderSeedCheckStatus, "at">,
) {
	seedChecks.set(accountKey(provider, username, password), {
		at: Date.now(),
		...status,
	});
}

export function recordSeedCheckFailure(
	account: TrackerAccount,
	error: unknown,
) {
	recordSeedCheck(account, {
		outcome: "failed",
		message: errorMessage(error),
	});
}

/** Statuses describe the saved settings, so the profile's start clean. */
export function clearProviderStatuses() {
	for (const id of providerIds) searches.delete(searchKey(id));
}

/** The statuses of the current profile's searches and tracker accounts. */
export function getProviderStatuses(): Partial<
	Record<ProviderId, ProviderStatus>
> {
	const config = getRuntimeConfig().config;
	return Object.fromEntries(
		providerIds.map((id) => {
			const login = trackerAccount(config, id);
			return [
				id,
				{
					search: searches.get(searchKey(id)),
					seedCheck:
						login &&
						seedChecks.get(accountKey(id, login.username, login.password)),
				},
			];
		}),
	);
}
