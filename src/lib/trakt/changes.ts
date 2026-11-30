// Changes made by hand to a profile's watch history, as Trakt is told of
// them: kept in a queue until Trakt has them. Nothing here talks to Trakt.

import {
	type EpisodeRef,
	entryKey,
	parseEpisode,
	positiveInteger,
	type ShowInput,
	type WatchState,
	type WatchType,
} from "@/lib/profiles/watch";

export type HistoryChange =
	| {
			kind: "add";
			type: WatchType;
			/** TMDB ID of the movie or show. */
			id: number;
			/** For shows: the episodes marked watched. */
			episodes?: EpisodeRef[];
			watchedAt: number;
	  }
	| {
			kind: "remove";
			type: WatchType;
			id: number;
			/** For shows: the episode; without one, all of the show. */
			episode?: EpisodeRef;
	  };

/** A queued change as the profile file has it, or undefined. */
export function parseHistoryChange(value: unknown): HistoryChange | undefined {
	if (!value || typeof value !== "object") return undefined;
	const change = value as Record<string, unknown>;
	const type =
		change.type === "movie" || change.type === "tv" ? change.type : undefined;
	if (!type || !positiveInteger(change.id)) return undefined;
	if (change.kind === "remove")
		return {
			kind: "remove",
			type,
			id: change.id,
			episode: type === "tv" ? parseEpisode(change.episode) : undefined,
		};
	if (change.kind !== "add" || typeof change.watchedAt !== "number")
		return undefined;
	const episodes = Array.isArray(change.episodes)
		? change.episodes.flatMap((episode) => parseEpisode(episode) ?? [])
		: [];
	if (type === "tv" && !episodes.length) return undefined;
	return {
		kind: "add",
		type,
		id: change.id,
		episodes: type === "tv" ? episodes : undefined,
		watchedAt: change.watchedAt,
	};
}

/** Episodes by season, as Trakt takes them. */
function seasons(episodes: EpisodeRef[], extra: object = {}) {
	const bySeason = new Map<number, number[]>();
	for (const { season, episode } of episodes)
		bySeason.set(season, [...(bySeason.get(season) ?? []), episode]);
	return [...bySeason].map(([number, numbers]) => ({
		number,
		episodes: numbers.map((episode) => ({ number: episode, ...extra })),
	}));
}

/**
 * The request a change makes: to `/sync/history` to add plays, to
 * `/sync/history/remove` to remove them.
 */
export function historyRequest(change: HistoryChange) {
	const ids = { tmdb: change.id };
	if (change.kind === "add") {
		const watched = { watched_at: new Date(change.watchedAt).toISOString() };
		return {
			path: "/sync/history",
			body:
				change.type === "movie"
					? { movies: [{ ids, ...watched }] }
					: {
							shows: [
								{ ids, seasons: seasons(change.episodes ?? [], watched) },
							],
						},
		};
	}
	return {
		path: "/sync/history/remove",
		body:
			change.type === "movie"
				? { movies: [{ ids }] }
				: {
						shows: [
							change.episode
								? { ids, seasons: seasons([change.episode]) }
								: { ids },
						],
					},
	};
}

/** Whether a `/sync/playback` item is of what `change` removes. */
export function removesPlayback(change: HistoryChange, item: unknown) {
	if (change.kind !== "remove" || !item || typeof item !== "object")
		return false;
	const playback = item as Record<string, unknown>;
	const tmdb = (media: unknown) =>
		(media as { ids?: { tmdb?: unknown } } | undefined)?.ids?.tmdb;
	if (change.type === "movie")
		return playback.type === "movie" && tmdb(playback.movie) === change.id;
	if (playback.type !== "episode" || tmdb(playback.show) !== change.id)
		return false;
	const episode = playback.episode as
		| { season?: unknown; number?: unknown }
		| undefined;
	return (
		!change.episode ||
		(episode?.season === change.episode.season &&
			episode?.number === change.episode.episode)
	);
}

/**
 * Whether Trakt has a movie or episode (by its watch state key) as watched,
 * as last read; undefined when not known.
 */
export type OnTrakt = (key: string) => boolean | undefined;

/**
 * Whether a hand mark adds a play to Trakt: for what is not watched here yet,
 * or (such as history from before the login) is but Trakt does not have.
 */
const addsPlay = (before: WatchState, key: string, onTrakt?: OnTrakt) =>
	!before.entries[key]?.watched || onTrakt?.(key) === false;

/**
 * The change a hand mark makes, given the entry before it: none for what was
 * watched already, so marking again adds no play to Trakt.
 */
export function markChange(
	before: WatchState,
	type: WatchType,
	id: number,
	episode: EpisodeRef | undefined,
	now: number,
	onTrakt?: OnTrakt,
): HistoryChange | undefined {
	if (!addsPlay(before, entryKey(type, id, episode), onTrakt)) return undefined;
	if (type === "tv" && !episode) return undefined;
	return {
		kind: "add",
		type,
		id,
		episodes: episode ? [episode] : undefined,
		watchedAt: now,
	};
}

/** The change marking a whole show watched makes: its episodes not watched yet. */
export function showMarkChange(
	before: WatchState,
	show: ShowInput,
	now: number,
	onTrakt?: OnTrakt,
): HistoryChange | undefined {
	const episodes = Object.entries(show.seasonEpisodes).flatMap(
		([season, count]) =>
			Array.from({ length: count }, (_, index) => ({
				season: Number(season),
				episode: index + 1,
			})).filter((ref) =>
				addsPlay(before, entryKey("tv", show.id, ref), onTrakt),
			),
	);
	return episodes.length
		? { kind: "add", type: "tv", id: show.id, episodes, watchedAt: now }
		: undefined;
}
