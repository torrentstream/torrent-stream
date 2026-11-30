import { ScrobbleFilter } from "./scrobble";

// What the Trakt code keeps in memory, per profile, in one place: kept on
// `global` so that it outlives module reloads in development.

/** A login waiting for the user to enter their code on Trakt. */
export interface PendingLogin {
	deviceCode: string;
	expiresAt: number;
	/** Seconds Trakt wants between checks. */
	interval: number;
	nextCheck: number;
}

interface TraktState {
	pendingLogins: Map<string, PendingLogin>;
	/** Token refreshes under way. */
	refreshes: Map<string, Promise<string | undefined>>;
	scrobbles: ScrobbleFilter;
	/** History syncs under way. */
	syncs: Map<string, Promise<void>>;
	/**
	 * When each profile may ask Trakt again: on every page load, but not again
	 * within seconds, and a Trakt that could not be reached is left alone for
	 * a while.
	 */
	nextSyncs: Map<string, number>;
	/** Hand changes queued so far, to tell whether one came in during a sync. */
	handChanges: Map<string, number>;
	/** Rounds of sending queued hand changes under way. */
	sending: Map<string, Promise<boolean>>;
}

declare global {
	var traktProcessState: TraktState | undefined;
}

global.traktProcessState ??= {
	pendingLogins: new Map(),
	refreshes: new Map(),
	scrobbles: new ScrobbleFilter(),
	syncs: new Map(),
	nextSyncs: new Map(),
	handChanges: new Map(),
	sending: new Map(),
};

export const traktState = global.traktProcessState;
