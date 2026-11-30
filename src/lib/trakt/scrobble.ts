// What to tell Trakt about playback: shared by the scrobbler and its tests.
// Nothing here talks to Trakt.

import {
	endsVideo,
	entryKey,
	type ProgressInput,
	recordsProgress,
} from "@/lib/profiles/watch";

/**
 * Trakt's scrobble actions: "start" shows it as watching now, "pause" keeps
 * the progress, and "stop" at 80% or more adds a play to the history.
 */
export type ScrobbleAction = "start" | "pause" | "stop";

export interface Scrobble {
	action: ScrobbleAction;
	/** The movie or episode, as the watch state keys it. */
	key: string;
	body: {
		progress: number;
		movie?: { ids: { tmdb: number } };
		show?: { ids: { tmdb: number } };
		episode?: { season: number; number: number };
	};
}

/**
 * The scrobble a progress report makes, or undefined for none: not for hand
 * marks, which are not playback, nor for what the history does not record.
 * It stops once the video counts as watched here, which is past Trakt's 80%.
 */
export function scrobbleFor(input: ProgressInput): Scrobble | undefined {
	if (input.byHand || !recordsProgress(input) || !(input.duration > 0))
		return undefined;
	const ended = endsVideo(input);
	const share = ended && input.watched ? 1 : input.position / input.duration;
	const progress = Math.round(Math.min(Math.max(share, 0), 1) * 10000) / 100;
	const item =
		input.type === "tv" && input.episode
			? {
					show: { ids: { tmdb: input.id } },
					episode: {
						season: input.episode.season,
						number: input.episode.episode,
					},
				}
			: { movie: { ids: { tmdb: input.id } } };
	return {
		action: ended ? "stop" : input.playing ? "start" : "pause",
		key: entryKey(input.type, input.id, input.episode),
		body: { ...item, progress },
	};
}

/** A "start" is sent again after this long, as Trakt's ends with the runtime. */
const startRefresh = 10 * 60 * 1000;

/**
 * Lets through only the scrobbles that say something new: progress is
 * reported every few seconds, Trakt needs to hear only of changes.
 */
export class ScrobbleFilter {
	private readonly last = new Map<
		string,
		{ key: string; action: ScrobbleAction; at: number }
	>();

	/** Whether to send `scrobble` for `profileId`; remembers it if so. */
	take(profileId: string, scrobble: Scrobble, now: number) {
		const last = this.last.get(profileId);
		const same = last?.key === scrobble.key && last.action === scrobble.action;
		if (same && (scrobble.action !== "start" || now - last.at < startRefresh))
			return false;
		this.last.set(profileId, {
			key: scrobble.key,
			action: scrobble.action,
			at: now,
		});
		return true;
	}

	/** Forgets a profile, so its next scrobble goes through. */
	forget(profileId: string) {
		this.last.delete(profileId);
	}
}
