// Trakt's watch history, read from its API and merged into a profile's watch
// state. Nothing here talks to Trakt. The merge only adds and updates, and
// what was deleted on Trakt is followed while logged in: what came from Trakt
// stays when the profile logs out.

import {
	clearProgress,
	type EpisodeRef,
	entryKey,
	minimumResumePosition,
	positiveInteger,
	titleKey,
	type WatchState,
	type WatchType,
} from "@/lib/profiles/watch";

/** A movie or episode watched on Trakt, last at `watchedAt`. */
export interface TraktWatched {
	type: WatchType;
	/** TMDB ID of the movie or show. */
	id: number;
	episode?: EpisodeRef;
	watchedAt: number;
}

/** A movie or episode paused on Trakt. */
export interface TraktPaused {
	type: WatchType;
	id: number;
	episode?: EpisodeRef;
	/** Percent watched. */
	progress: number;
	/** Length in seconds, when Trakt knows it. */
	runtime?: number;
	pausedAt: number;
}

export interface TraktHistory {
	watched: TraktWatched[];
	paused: TraktPaused[];
}

export const record = (value: unknown): Record<string, unknown> =>
	value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
const list = (value: unknown) => (Array.isArray(value) ? value : []);
const time = (value: unknown) => {
	const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isFinite(parsed) ? parsed : undefined;
};
const tmdbId = (item: unknown) => {
	const id = record(record(item).ids).tmdb;
	return positiveInteger(id) ? id : undefined;
};
const episodeRef = (season: unknown, episode: unknown) =>
	typeof season === "number" &&
	Number.isSafeInteger(season) &&
	season >= 0 &&
	positiveInteger(episode)
		? { season, episode }
		: undefined;

/** Movies of `/sync/watched/movies`. */
export function parseWatchedMovies(value: unknown): TraktWatched[] {
	return list(value).flatMap((item) => {
		const id = tmdbId(record(item).movie);
		const watchedAt = time(record(item).last_watched_at);
		return id && watchedAt ? [{ type: "movie" as const, id, watchedAt }] : [];
	});
}

/**
 * Episodes of `/sync/history/episodes`, each as last watched: the history
 * has every play. (`/sync/watched/shows` no longer lists the episodes.)
 */
export function parseEpisodeHistory(value: unknown): TraktWatched[] {
	const latest = new Map<string, TraktWatched>();
	for (const raw of list(value)) {
		const item = record(raw);
		const id = tmdbId(item.show);
		const episode = record(item.episode);
		const ref = episodeRef(episode.season, episode.number);
		const watchedAt = time(item.watched_at);
		if (!id || !ref || !watchedAt) continue;
		const key = `${id}:${ref.season}:${ref.episode}`;
		if ((latest.get(key)?.watchedAt ?? 0) < watchedAt)
			latest.set(key, { type: "tv", id, episode: ref, watchedAt });
	}
	return [...latest.values()];
}

/** Movies and episodes of `/sync/playback`, read with `extended=full`. */
export function parsePlayback(value: unknown): TraktPaused[] {
	return list(value).flatMap((raw): TraktPaused[] => {
		const item = record(raw);
		const progress = item.progress;
		const pausedAt = time(item.paused_at);
		if (typeof progress !== "number" || !(progress >= 0) || !pausedAt)
			return [];
		const minutes = (media: unknown) => {
			const runtime = record(media).runtime;
			return positiveInteger(runtime) ? runtime * 60 : undefined;
		};
		if (item.type === "movie") {
			const id = tmdbId(item.movie);
			return id
				? [
						{
							type: "movie" as const,
							id,
							progress: Math.min(progress, 100),
							runtime: minutes(item.movie),
							pausedAt,
						},
					]
				: [];
		}
		const id = tmdbId(item.show);
		const episode = record(item.episode);
		const ref = episodeRef(episode.season, episode.number);
		return item.type === "episode" && id && ref
			? [
					{
						type: "tv" as const,
						id,
						episode: ref,
						progress: Math.min(progress, 100),
						runtime: minutes(episode),
						pausedAt,
					},
				]
			: [];
	});
}

/**
 * Trakt activity this close to local activity is the same play, mostly this
 * app's own scrobbles coming back: it changes nothing here.
 */
const sameActivity = 5 * 60 * 1000;

const newer = (at: number, than: number | undefined) =>
	than === undefined || at > than + sameActivity;

/** Moves the title to what was watched or paused on Trakt at `at`. */
function touchTitle(
	state: WatchState,
	type: WatchType,
	id: number,
	episode: EpisodeRef | undefined,
	at: number,
) {
	const key = titleKey(type, id);
	const title = state.titles[key];
	if (title && !newer(at, title.updatedAt)) return;
	state.titles[key] = {
		type,
		id,
		// A special leaves a show at the regular episode it was at.
		last:
			episode && (episode.season > 0 || !title?.last?.season)
				? episode
				: title?.last,
		seasonEpisodes: title?.seasonEpisodes,
		updatedAt: at,
		// Played again, if on Trakt: back to "Continue watching".
		hidden: undefined,
	};
}

/**
 * Merges Trakt's history into `state`, in place: the newer side wins for
 * each movie and episode, and nothing is removed.
 */
export function mergeTraktHistory(state: WatchState, history: TraktHistory) {
	// Oldest first, so a show ends at the episode watched last.
	const watched = history.watched.toSorted((a, b) => a.watchedAt - b.watchedAt);
	for (const item of watched) {
		const key = entryKey(item.type, item.id, item.episode);
		const entry = state.entries[key];
		const later = newer(item.watchedAt, entry?.updatedAt);
		const next = {
			// Finished on Trakt after it was last played here.
			position: later ? 0 : (entry?.position ?? 0),
			duration: entry?.duration ?? 0,
			watched: true,
			watchedAt: Math.max(item.watchedAt, entry?.watchedAt ?? 0),
			updatedAt: later
				? item.watchedAt
				: Math.max(entry?.updatedAt ?? 0, item.watchedAt),
			stream: entry?.stream,
		};
		// Replaced only when it changes: profile storage writes what is new,
		// and most of the history is the same on every sync.
		if (
			!entry ||
			entry.position !== next.position ||
			!entry.watched ||
			entry.watchedAt !== next.watchedAt ||
			entry.updatedAt !== next.updatedAt
		)
			state.entries[key] = next;
		touchTitle(state, item.type, item.id, item.episode, item.watchedAt);
	}
	const paused = history.paused.toSorted((a, b) => a.pausedAt - b.pausedAt);
	for (const item of paused) {
		const key = entryKey(item.type, item.id, item.episode);
		const entry = state.entries[key];
		if (!newer(item.pausedAt, entry?.updatedAt)) continue;
		const duration = entry?.duration || item.runtime;
		if (!duration) continue;
		const position = (item.progress / 100) * duration;
		if (position < minimumResumePosition) continue;
		state.entries[key] = {
			position,
			duration,
			watched: entry?.watched ?? false,
			watchedAt: entry?.watchedAt,
			updatedAt: item.pausedAt,
			stream: entry?.stream,
		};
		touchTitle(state, item.type, item.id, item.episode, item.pausedAt);
	}
}

/** A movie or episode of one of Trakt's lists. */
export type TraktItem = Pick<TraktWatched, "type" | "id" | "episode">;

/** The watch state keys of what a list of Trakt's has. */
export const traktKeys = (items: TraktItem[]) =>
	items.map((item) => entryKey(item.type, item.id, item.episode));

/** The movie or episode a watch state key is of, or undefined. */
function parseEntryKey(key: string) {
	const [type, id, season, episode] = key.split(":");
	if (type === "movie" && positiveInteger(Number(id)) && season === undefined)
		return { type: "movie" as const, id: Number(id) };
	const ref = episodeRef(Number(season), Number(episode));
	return type === "tv" && positiveInteger(Number(id)) && ref
		? { type: "tv" as const, id: Number(id), episode: ref }
		: undefined;
}

/** A movie or episode Trakt had at `since`, and no longer has. */
export interface TraktRemoval {
	key: string;
	since: number;
}

/**
 * Follows what was deleted on Trakt, in place: what left its watched list is
 * no longer watched here, what left its paused list no longer resumes. Not
 * what was played here since Trakt last had it, nor (for paused ones) what
 * Trakt now has as watched: finished, not deleted.
 */
export function followTraktRemovals(
	state: WatchState,
	removed: { watched?: TraktRemoval[]; paused?: TraktRemoval[] },
	stillWatched: ReadonlySet<string>,
) {
	for (const { key, since } of removed.watched ?? []) {
		const entry = state.entries[key];
		const item = parseEntryKey(key);
		if (!entry || !item || entry.updatedAt > since) continue;
		clearProgress(state, item.type, item.id, item.episode);
	}
	for (const { key, since } of removed.paused ?? []) {
		const entry = state.entries[key];
		const item = parseEntryKey(key);
		if (
			!entry ||
			!item ||
			stillWatched.has(key) ||
			entry.updatedAt > since ||
			entry.position === 0
		)
			continue;
		if (entry.watched) state.entries[key] = { ...entry, position: 0 };
		else clearProgress(state, item.type, item.id, item.episode);
	}
}
