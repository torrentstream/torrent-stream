// Watch state of a profile: shared by the server (storage, validation) and the
// browser (progress bars, continue watching). Nothing here touches the disk.

import type { StremioStream } from "@/lib/search/stremio";

export type WatchType = "movie" | "tv";

export interface EpisodeRef {
	season: number;
	episode: number;
}

/** Progress of one movie or episode. */
export interface WatchEntry {
	/** Where to resume, in seconds; 0 when it ended or was marked by hand. */
	position: number;
	/** Length of the video in seconds, as the player reported it. */
	duration: number;
	/** Stays set while it is played again. */
	watched: boolean;
	/**
	 * When it was last watched: finished playing, or marked by hand when it
	 * was not watched yet. Set with `watched`.
	 */
	watchedAt?: number;
	updatedAt: number;
	/** The stream it was last played from, to play it again in one click. */
	stream?: SavedStream;
}

/**
 * A stream as it is kept in the watch history: its address, a path on this
 * server so it works from any host name, and what picks a like stream for the
 * next episode. Its subtitles are looked up again when it plays.
 */
export interface SavedStream {
	name: string;
	description?: string;
	url: string;
	behaviorHints?: {
		bingeGroup?: string;
		filename?: string;
		videoSize?: number;
	};
}

/**
 * A movie or show in the watch history. Its name and pictures come from TMDB,
 * in the language of the moment.
 */
export interface WatchTitle {
	type: WatchType;
	id: number;
	/** For shows: the episode last played, or marked watched past it. */
	last?: EpisodeRef;
	/** For shows: aired episodes of each regular season (specials left out). */
	seasonEpisodes?: SeasonEpisodes;
	updatedAt: number;
	/** Removed from "Continue watching" until it is played again. */
	hidden?: boolean;
}

/** Episodes in each regular season of a show, by season number. */
export type SeasonEpisodes = Record<string, number>;

export interface WatchState {
	titles: Record<string, WatchTitle>;
	entries: Record<string, WatchEntry>;
}

export interface Profile {
	id: string;
	name: string;
	color: string;
}

export const profileColors = [
	"#ef4444",
	"#f97316",
	"#eab308",
	"#22c55e",
	"#14b8a6",
	"#3b82f6",
	"#8b5cf6",
	"#ec4899",
] as const;

/**
 * Where a video counts as watched: with 8% left, so the credits can be
 * skipped. For episodes at the latest 2 minutes before the end, as their
 * credits are short however long they run.
 */
export function watchedPosition(duration: number, episode: boolean) {
	const left = duration * 0.08;
	return duration - (episode ? Math.min(left, 120) : left);
}
/** Positions this close to the start are not worth resuming. */
export const minimumResumePosition = 30;

export function titleKey(type: WatchType, id: number) {
	return `${type}:${id}`;
}

export function entryKey(type: WatchType, id: number, episode?: EpisodeRef) {
	return type === "tv" && episode
		? `tv:${id}:${episode.season}:${episode.episode}`
		: `movie:${id}`;
}

/** Where to resume, or undefined when it should start from the beginning. */
export function resumePosition(entry: WatchEntry | undefined) {
	if (!entry || entry.position < minimumResumePosition) return undefined;
	return entry.position;
}

/** Share of the video watched, for progress bars; undefined when none. */
export function progressShare(entry: WatchEntry | undefined) {
	if (!entry || entry.watched || !(entry.duration > 0)) return undefined;
	const share = entry.position / entry.duration;
	return share > 0 ? Math.min(share, 1) : undefined;
}

/** Negative when `a` comes before `b` in a show. */
const compareEpisodes = (a: EpisodeRef, b: EpisodeRef) =>
	a.season - b.season || a.episode - b.episode;

export const sameEpisode = (
	a: EpisodeRef | undefined,
	b: EpisodeRef | undefined,
) => a?.season === b?.season && a?.episode === b?.episode;

/** The progress of each episode of a show. */
function showEntries(state: WatchState, id: number) {
	const prefix = `tv:${id}:`;
	return Object.entries(state.entries).flatMap(([key, entry]) => {
		if (!key.startsWith(prefix)) return [];
		const [season, episode] = key.slice(prefix.length).split(":").map(Number);
		return [{ ref: { season, episode }, entry }];
	});
}

/**
 * Episodes in each regular season of a show that have aired, when the last
 * aired one is known; specials left out. Undefined before anything aired.
 */
export function regularSeasonEpisodes(
	details:
		| {
				seasons?: { season_number: number; episode_count: number }[];
				last_episode_to_air?: {
					season_number: number;
					episode_number: number;
				} | null;
		  }
		| undefined,
): SeasonEpisodes | undefined {
	if (details?.last_episode_to_air === null) return undefined;
	// A special aired last says nothing about the regular seasons.
	const aired =
		details?.last_episode_to_air?.season_number === 0
			? undefined
			: details?.last_episode_to_air;
	const counts = (details?.seasons ?? [])
		.filter(
			(season) =>
				season.season_number > 0 &&
				(!aired || season.season_number <= aired.season_number),
		)
		.map((season): [string, number] => [
			String(season.season_number),
			aired && season.season_number === aired.season_number
				? Math.min(season.episode_count, aired.episode_number)
				: season.episode_count,
		])
		.filter(([, count]) => count > 0);
	return counts.length ? Object.fromEntries(counts) : undefined;
}

/** The aired episode after `ref`, by a show's episode counts; none after specials. */
export function episodeAfter(
	ref: EpisodeRef,
	counts: SeasonEpisodes | undefined,
): EpisodeRef | undefined {
	if (!counts || ref.season === 0) return undefined;
	if ((counts[ref.season] ?? 0) > ref.episode)
		return { season: ref.season, episode: ref.episode + 1 };
	const season = Object.keys(counts)
		.map(Number)
		.filter((number) => number > ref.season)
		.sort((a, b) => a - b)[0];
	return season === undefined ? undefined : { season, episode: 1 };
}

/** The aired episode before `ref`, by a show's episode counts; none before specials. */
export function episodeBefore(
	ref: EpisodeRef,
	counts: SeasonEpisodes | undefined,
): EpisodeRef | undefined {
	if (!counts || ref.season === 0) return undefined;
	if (ref.episode > 1) return { season: ref.season, episode: ref.episode - 1 };
	const season = Object.keys(counts)
		.map(Number)
		.filter((number) => number > 0 && number < ref.season && counts[number])
		.sort((a, b) => b - a)[0];
	return season === undefined ? undefined : { season, episode: counts[season] };
}

export interface ContinueItem {
	title: WatchTitle;
	/** The episode to continue with, for shows. */
	episode?: EpisodeRef;
	/** Progress of what is continued; undefined for an unstarted next episode. */
	entry?: WatchEntry;
}

/**
 * What to continue of a title: a movie or episode in progress, or the next
 * aired episode once the last played one was watched. `seasonEpisodes` are
 * the show's counts when fresher than the saved ones.
 */
function continueItem(
	state: WatchState,
	title: WatchTitle,
	seasonEpisodes?: SeasonEpisodes,
): ContinueItem | undefined {
	const last = title.type === "tv" ? title.last : undefined;
	if (title.type === "tv" && !last) return undefined;
	const entry = state.entries[entryKey(title.type, title.id, last)];
	if (resumePosition(entry) !== undefined)
		return { title, episode: last, entry };
	if (!last || !entry?.watched) return undefined;
	const next = episodeAfter(last, seasonEpisodes ?? title.seasonEpisodes);
	if (!next) return undefined;
	const nextEntry = state.entries[entryKey("tv", title.id, next)];
	return {
		title,
		episode: next,
		entry: resumePosition(nextEntry) !== undefined ? nextEntry : undefined,
	};
}

/**
 * The earliest time a title was played at to be continued, for a window of
 * `days` (the setting); undefined for no limit.
 */
export function continueSince(days: number, now: number) {
	return days > 0 ? now - days * 24 * 60 * 60 * 1000 : undefined;
}

/** Whether a title belongs in "Continue watching" at all. */
const continuable = (title: WatchTitle, since: number | undefined) =>
	!title.hidden && (since === undefined || title.updatedAt >= since);

/**
 * Titles to continue, most recent first: movies and episodes in progress, and
 * the next episode of shows whose last played episode was watched. `fresh`
 * holds shows' episode counts when newer than the saved ones. Titles last
 * played before `since` are left out.
 */
export function continueWatching(
	state: WatchState,
	fresh: Record<number, SeasonEpisodes | undefined> = {},
	since?: number,
): ContinueItem[] {
	return Object.values(state.titles)
		.flatMap((title) => {
			const item =
				continuable(title, since) &&
				continueItem(state, title, fresh[title.id]);
			return item ? [item] : [];
		})
		.sort((a, b) => b.title.updatedAt - a.title.updatedAt);
}

/**
 * Shows watched up to the last episode their saved counts know of: a newer
 * episode may have aired since.
 */
export function caughtUpShows(state: WatchState, since?: number) {
	return Object.values(state.titles).flatMap((title) =>
		title.type === "tv" &&
		continuable(title, since) &&
		title.last &&
		state.entries[entryKey("tv", title.id, title.last)]?.watched &&
		!episodeAfter(title.last, title.seasonEpisodes)
			? [title.id]
			: [],
	);
}

/**
 * The episode a show should continue with, if any. Also for a show taken off
 * "Continue watching": that hides the row's card, not the progress.
 */
export function continueEpisode(
	state: WatchState,
	id: number,
	seasonEpisodes?: SeasonEpisodes,
) {
	const title = state.titles[titleKey("tv", id)];
	return title && continueItem(state, title, seasonEpisodes)?.episode;
}

/**
 * The progress bar of a movie or show poster. A show's share runs up to its
 * furthest watched regular episode, counting everything before it as seen; it
 * is watched once that is the last aired one. `seasonEpisodes` are the show's
 * counts when fresher than the saved ones.
 */
export function titleWatch(
	state: WatchState,
	type: WatchType,
	id: number,
	seasonEpisodes?: SeasonEpisodes,
): { watched: boolean; share?: number } {
	if (type === "movie") {
		const entry = state.entries[entryKey("movie", id)];
		return { watched: Boolean(entry?.watched), share: progressShare(entry) };
	}
	const counts =
		seasonEpisodes ?? state.titles[titleKey("tv", id)]?.seasonEpisodes;
	const furthest = showEntries(state, id)
		.filter(({ ref, entry }) => entry.watched && ref.season > 0)
		.map(({ ref }) => ref)
		.sort((a, b) => compareEpisodes(b, a))[0];
	// Counts that do not know its season yet are no measure.
	if (!furthest || !counts || !Object.hasOwn(counts, furthest.season))
		return { watched: false };
	const seasons = Object.entries(counts).map(([season, count]) => ({
		season: Number(season),
		count,
	}));
	const total = seasons.reduce((sum, { count }) => sum + count, 0);
	const seen =
		seasons
			.filter(({ season }) => season < furthest.season)
			.reduce((sum, { count }) => sum + count, 0) +
		Math.min(furthest.episode, counts[furthest.season]);
	return seen >= total
		? { watched: true }
		: { watched: false, share: seen / total };
}

// Input checks for the server actions, which accept anything a browser sends.

// Short, and random enough not to be guessed by accident.
const profileIdPattern = /^[a-f0-9]{8}$/;

export function isProfileId(value: unknown): value is string {
	return typeof value === "string" && profileIdPattern.test(value);
}

export function cleanProfileName(value: unknown) {
	if (typeof value !== "string") return undefined;
	const name = value.replace(/\s+/g, " ").trim().slice(0, 40);
	return name || undefined;
}

export function isProfileColor(value: unknown): value is string {
	return (
		typeof value === "string" &&
		(profileColors as readonly string[]).includes(value)
	);
}

export const positiveInteger = (value: unknown): value is number =>
	typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const nonNegativeInteger = (value: unknown): value is number =>
	typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const seconds = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0
		? Math.min(value, 24 * 60 * 60)
		: undefined;

export function parseEpisode(value: unknown): EpisodeRef | undefined {
	if (!value || typeof value !== "object") return undefined;
	const { season, episode } = value as Record<string, unknown>;
	return nonNegativeInteger(season) && positiveInteger(episode)
		? { season, episode }
		: undefined;
}

/** At most this many episodes are counted, or marked in one go. */
const maxEpisodes = 5000;

function parseSeasonEpisodes(value: unknown): SeasonEpisodes | undefined {
	if (!value || typeof value !== "object") return undefined;
	const counts = Object.entries(value as Record<string, unknown>).filter(
		(pair): pair is [string, number] =>
			/^[1-9]\d{0,3}$/.test(pair[0]) && positiveInteger(pair[1]),
	);
	const total = counts.reduce((sum, [, count]) => sum + count, 0);
	return counts.length && total <= maxEpisodes
		? Object.fromEntries(counts)
		: undefined;
}

export interface ProgressInput {
	type: WatchType;
	id: number;
	episode?: EpisodeRef;
	seasonEpisodes?: SeasonEpisodes;
	position: number;
	duration: number;
	/** Ended, or marked as watched by hand. */
	watched?: boolean;
	/**
	 * Marked as watched by hand: it moves a show on only past its last played
	 * episode, and does not bring it back to "Continue watching".
	 */
	byHand?: boolean;
	/** The stream playing; kept from earlier progress when missing. */
	stream?: SavedStream;
	/** Still playing, rather than paused or closed; for scrobbling. */
	playing?: boolean;
}

const text = (value: unknown, max: number) =>
	typeof value === "string" && value.length <= max ? value : undefined;

/** The path and query of a stream address on this server, or undefined. */
function serverPath(value: unknown, prefix: string) {
	if (typeof value !== "string" || value.length > 8192) return undefined;
	try {
		const url = new URL(value, "http://localhost");
		return url.pathname.startsWith(prefix)
			? `${url.pathname}${url.search}`
			: undefined;
	} catch {
		return undefined;
	}
}

/**
 * The part of a stream worth keeping (not its subtitles), or undefined when it
 * is not one this server plays. Accepts streams from the API and saved ones.
 */
export function parseStream(value: unknown): SavedStream | undefined {
	if (!value || typeof value !== "object") return undefined;
	const stream = value as Partial<StremioStream>;
	const name = text(stream.name, 200);
	const url = serverPath(stream.url, "/api/file/");
	if (name === undefined || !url) return undefined;
	const hints = (stream.behaviorHints ?? {}) as Record<string, unknown>;
	return {
		name,
		description: text(stream.description, 4000),
		url,
		behaviorHints: {
			bingeGroup: text(hints.bingeGroup, 1000),
			filename: text(hints.filename, 1000),
			videoSize: nonNegativeInteger(hints.videoSize)
				? hints.videoSize
				: undefined,
		},
	};
}

export function parseProgressInput(value: unknown): ProgressInput | undefined {
	if (!value || typeof value !== "object") return undefined;
	const input = value as Record<string, unknown>;
	const type =
		input.type === "movie" || input.type === "tv" ? input.type : undefined;
	const position = seconds(input.position);
	const duration = seconds(input.duration);
	const episode = parseEpisode(input.episode);
	if (
		!type ||
		!positiveInteger(input.id) ||
		position === undefined ||
		duration === undefined ||
		(type === "tv" && !episode)
	)
		return undefined;
	const tv = type === "tv";
	return {
		type,
		id: input.id,
		episode: tv ? episode : undefined,
		seasonEpisodes: tv ? parseSeasonEpisodes(input.seasonEpisodes) : undefined,
		position,
		duration,
		watched: input.watched === true,
		byHand: input.byHand === true,
		stream: parseStream(input.stream),
		playing: input.playing === true,
	};
}

/** Whether progress ends the video: played to its end, or marked watched. */
export const endsVideo = (input: ProgressInput) =>
	input.watched === true ||
	(input.duration > 0 &&
		input.position >= watchedPosition(input.duration, input.type === "tv"));

/** Whether progress is recorded at all: a glance does not change the history. */
export const recordsProgress = (input: ProgressInput) =>
	endsVideo(input) || input.position >= minimumResumePosition;

/**
 * Records progress in `state`, in place. The first seconds are ignored, and a
 * watched video stays watched while it is played again.
 */
export function applyProgress(
	state: WatchState,
	input: ProgressInput,
	now: number,
) {
	const key = entryKey(input.type, input.id, input.episode);
	const entry = state.entries[key];
	const ended = endsVideo(input);
	// Nothing is recorded until it has played long enough to resume, so a
	// glance does not change the history.
	if (!recordsProgress(input)) return;
	// Played to the end it is watched again; a hand mark keeps an earlier date.
	const watchedAt = !ended
		? entry?.watchedAt
		: input.byHand && entry?.watched
			? (entry.watchedAt ?? now)
			: now;
	state.entries[key] = {
		position: ended ? 0 : input.position,
		duration: input.duration,
		watched: ended || entry?.watched === true,
		watchedAt,
		updatedAt: now,
		stream: input.stream ?? entry?.stream,
	};
	const tKey = titleKey(input.type, input.id);
	const previous = state.titles[tKey];
	// Playing moves a show to the episode; a hand mark only forward. A special
	// leaves it at the regular episode it was at.
	const special =
		input.episode?.season === 0 && (previous?.last?.season ?? 0) > 0;
	const moves =
		!special &&
		(!input.byHand ||
			!input.episode ||
			!previous?.last ||
			compareEpisodes(input.episode, previous.last) >= 0);
	state.titles[tKey] = {
		type: input.type,
		id: input.id,
		last: moves ? (input.episode ?? previous?.last) : previous?.last,
		seasonEpisodes: input.seasonEpisodes ?? previous?.seasonEpisodes,
		updatedAt: moves || !previous ? now : previous.updatedAt,
		hidden: input.byHand ? previous?.hidden : undefined,
	};
}

/**
 * Marks a movie or episode as not watched and forgets its position; for a show
 * without `episode`, every episode. A title with nothing left leaves the
 * history.
 */
export function clearProgress(
	state: WatchState,
	type: WatchType,
	id: number,
	episode?: EpisodeRef,
) {
	if (type === "tv" && !episode)
		for (const { ref } of showEntries(state, id))
			delete state.entries[entryKey("tv", id, ref)];
	else delete state.entries[entryKey(type, id, episode)];
	const key = titleKey(type, id);
	const left = type === "tv" ? showEntries(state, id) : [];
	if (!left.length) {
		delete state.titles[key];
		return;
	}
	// A show whose last episode was cleared goes back to the one played most
	// recently, the furthest on a tie.
	const title = state.titles[key];
	if (title?.last && sameEpisode(title.last, episode))
		state.titles[key] = {
			...title,
			last: left.sort(
				(a, b) =>
					b.entry.updatedAt - a.entry.updatedAt ||
					compareEpisodes(b.ref, a.ref),
			)[0].ref,
		};
}

/** Takes a title off "Continue watching" until it is played again. */
export function hideTitle(state: WatchState, type: WatchType, id: number) {
	const key = titleKey(type, id);
	const title = state.titles[key];
	// Replaced, not changed in place: profile storage writes what is new.
	if (title) state.titles[key] = { ...title, hidden: true };
}

export interface ShowInput {
	id: number;
	seasonEpisodes: SeasonEpisodes;
}

export function parseShowInput(value: unknown): ShowInput | undefined {
	if (!value || typeof value !== "object") return undefined;
	const input = value as Record<string, unknown>;
	const seasonEpisodes = parseSeasonEpisodes(input.seasonEpisodes);
	if (!positiveInteger(input.id) || !seasonEpisodes) return undefined;
	return { id: input.id, seasonEpisodes };
}

/**
 * Marks every aired regular episode of a show as watched, as `seasonEpisodes`
 * counts them. Like any hand mark, it does not bring the show back to
 * "Continue watching".
 */
export function markShowWatched(
	state: WatchState,
	input: ShowInput,
	now: number,
) {
	const seasons = Object.entries(input.seasonEpisodes).map(
		([season, count]) => ({ season: Number(season), count }),
	);
	for (const { season, count } of seasons)
		for (let episode = 1; episode <= count; episode++) {
			const key = entryKey("tv", input.id, { season, episode });
			const entry = state.entries[key];
			state.entries[key] = {
				position: 0,
				duration: entry?.duration ?? 0,
				watched: true,
				watchedAt: entry?.watched ? (entry.watchedAt ?? now) : now,
				updatedAt: now,
				stream: entry?.stream,
			};
		}
	const final = seasons.sort((a, b) => b.season - a.season)[0];
	const finalRef = { season: final.season, episode: final.count };
	const key = titleKey("tv", input.id);
	const previous = state.titles[key];
	// Like any hand mark, only forward: counts may lag behind what was played.
	const moves =
		!previous?.last || compareEpisodes(finalRef, previous.last) >= 0;
	state.titles[key] = {
		type: "tv",
		id: input.id,
		last: moves ? finalRef : previous.last,
		seasonEpisodes: input.seasonEpisodes,
		updatedAt: moves || !previous ? now : previous.updatedAt,
		hidden: previous?.hidden,
	};
}
