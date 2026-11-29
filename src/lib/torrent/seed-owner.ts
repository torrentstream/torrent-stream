/** Who a seed record belongs to: the tracker account it is seeded for. */
export interface SeedOwner {
	provider?: string;
	account?: string;
}

export const sameSeedOwner = (a: SeedOwner, b: SeedOwner) =>
	a.provider === b.provider && a.account === b.account;

export type SeedClaim =
	/** No record yet: the account starts one. */
	| "new"
	/** The record is the account's already. */
	| "own"
	/** Its owner no longer seeds: the account starts over with it. */
	| "takeover"
	/** Its owner still seeds: it stays theirs, and the account only streams. */
	| "refused";

/**
 * What becomes of a torrent's seed record when `account`, whose torrent file
 * is the one loaded, wants it seeded. A torrent announces to one account's
 * tracker address, so its record, saved torrent file and upload count belong
 * to one account, and are never shared or merged.
 */
export function claimSeed(
	owner: SeedOwner | undefined,
	account: SeedOwner,
	seedsFor: (owner: SeedOwner) => boolean,
): SeedClaim {
	if (!owner) return "new";
	if (sameSeedOwner(owner, account)) return "own";
	return seedsFor(owner) ? "refused" : "takeover";
}
