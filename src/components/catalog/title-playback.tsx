"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import useSWR, { mutate } from "swr";
import { useLanguage } from "@/components/language-provider";
import { useProfiles } from "@/components/profiles/profile-provider";
import {
	fetchCatalog,
	type MediaType,
	type SeasonDetails,
	type TitleDetails,
	titleName,
	titleYear,
} from "@/lib/media/catalog";
import {
	continueEpisode,
	type EpisodeRef,
	entryKey,
	episodeAfter,
	episodeBefore,
	parseStream,
	regularSeasonEpisodes,
	resumePosition,
	type WatchState,
	type WatchTitle,
	titleKey as watchTitleKey,
} from "@/lib/profiles/watch";
import type { StremioStream } from "@/lib/search/stremio";
import { pickNextStream } from "./next-stream";
import { PlayerOverlay } from "./stream-picker";

// Playing a title: the player, its progress reports and stepping to the
// previous or next episode. Used by the title page, "Continue watching" and
// the title cards.

export const catalogFetchOptions = {
	revalidateOnFocus: false,
	shouldRetryOnError: false,
};

/** Stream searches are slow; one per page visit is enough. */
export const streamListOptions = {
	...catalogFetchOptions,
	revalidateIfStale: false,
	revalidateOnReconnect: false,
};

export const titleKey = (type: MediaType, id: number, language: string) =>
	`/api/catalog?type=${type}&id=${id}&language=${language}`;

export const seasonKey = (id: number, season: number, language: string) =>
	`/api/catalog?type=tv&id=${id}&season=${season}&language=${language}`;

/** A movie's or episode's streams, found with the profile's settings. */
export const streamsKey = (profileId: string, type: MediaType, id: string) =>
	`/api/addon/${profileId}/stream/${type === "tv" ? "series" : "movie"}/${id}.json`;

/** A movie's or episode's streams, best first. */
export interface StreamList {
	streams: StremioStream[];
	/** The stream to start without asking, as an index into `streams`. */
	autoplay?: number;
	subtitleError?: string;
}

// Requests on their way, by key, so a page and its player share one.
const inFlight = new Map<string, Promise<unknown>>();

/** Fetches `key`, joining a request for it already on its way. */
export function fetchShared<T>(key: string) {
	let request = inFlight.get(key) as Promise<T> | undefined;
	if (!request) {
		request = fetchCatalog<T>(key).finally(() => inFlight.delete(key));
		inFlight.set(key, request);
	}
	return request;
}

/**
 * What is already loaded for `key`, else fetched and kept for the page (a
 * stream search is slow).
 */
export async function fetchCached<T>(key: string) {
	const data = await mutate<T>(
		key,
		async (current) => current ?? fetchShared<T>(key),
		{ revalidate: false },
	);
	if (!data) throw new Error("Nothing loaded");
	return data;
}

/** The IMDb id streams are searched by. */
export function streamImdbId(
	title: TitleDetails | undefined,
	season: SeasonDetails | undefined,
) {
	return (
		season?.stream_reference?.imdbId ||
		title?.imdb_id ||
		title?.external_ids?.imdb_id ||
		undefined
	);
}

/** The stream id of a movie or episode ("tt123" or "tt123:1:2"), when known. */
export function streamIdOf(
	title: TitleDetails | undefined,
	season: SeasonDetails | undefined,
	ref?: EpisodeRef,
) {
	const imdbId = streamImdbId(title, season);
	if (!imdbId) return undefined;
	if (!ref) return imdbId;
	const streamSeason =
		season?.stream_reference?.seasons?.[ref.season] ?? ref.season;
	return `${imdbId}:${streamSeason}:${ref.episode}`;
}

/** Episodes of a season, in order. */
export function sortedEpisodes(season: SeasonDetails | undefined) {
	return [...(season?.episodes ?? [])].sort(
		(a, b) => a.episode_number - b.episode_number,
	);
}

const episodeIn = (ref: EpisodeRef, season: SeasonDetails | undefined) =>
	season?.episodes.find((item) => item.episode_number === ref.episode);

interface Playing {
	stream: StremioStream;
	/** The episode playing, for shows. */
	episode?: EpisodeRef;
	resumeAt?: number;
	autoResume?: boolean;
	/** Its subtitles are still being looked up; it plays once they are. */
	subtitlesPending?: boolean;
}

export function useTitlePlayback({
	type,
	id,
	details,
	saved,
	onEpisodeChange,
	onNoStream,
	onClose,
}: {
	type: MediaType;
	id: number;
	/** The title from TMDB; playing can start before it has loaded. */
	details?: TitleDetails;
	/** What the watch history knows, used until `details` load. */
	saved?: WatchTitle;
	/** Called when the player moves to the previous or next episode. */
	onEpisodeChange?: (ref: EpisodeRef) => void;
	/**
	 * Called with what to choose a stream for, when another episode has no
	 * matching stream or a stream cannot be loaded.
	 */
	onNoStream?: (ref?: EpisodeRef) => void;
	onClose?: () => void;
}) {
	const { language } = useLanguage();
	const { profile, watch, saveProgress } = useProfiles();
	const [playing, setPlaying] = useState<Playing | null>(null);
	const playingEpisode = playing?.episode;
	const season = useSWR<SeasonDetails>(
		type === "tv" && playingEpisode
			? seasonKey(id, playingEpisode.season, language)
			: null,
		fetchCatalog,
		catalogFetchOptions,
	);
	const counts = regularSeasonEpisodes(details) ?? saved?.seasonEpisodes;
	const neighbours = playingEpisode && {
		previous: episodeBefore(playingEpisode, counts),
		next: episodeAfter(playingEpisode, counts),
	};
	// The names of episodes in a neighbouring season, for their titles.
	const otherSeason = [neighbours?.next, neighbours?.previous].find(
		(ref) => ref && ref.season !== playingEpisode?.season,
	)?.season;
	const adjacent = useSWR<SeasonDetails>(
		otherSeason === undefined ? null : seasonKey(id, otherSeason, language),
		fetchCatalog,
		catalogFetchOptions,
	);

	const name = details ? titleName(details) : "";
	const year = details ? titleYear(details) : "";
	const heading = `${name}${year ? ` (${year})` : ""}`;
	const playerTitle = (ref?: EpisodeRef) => {
		if (!ref) return heading;
		const label = episodeIn(
			ref,
			ref.season === playingEpisode?.season
				? season.data
				: ref.season === otherSeason
					? adjacent.data
					: undefined,
		)?.name;
		return `${heading} · S${ref.season} E${ref.episode}${label ? ` · ${label}` : ""}`;
	};

	const watchRef = useRef(watch);
	watchRef.current = watch;
	// The start in progress; another start or closing replaces it.
	const starting = useRef<StremioStream>(undefined);
	/**
	 * Opens the player for a movie or episode at once, preparing as for any
	 * stream, while its stream is found. A saved stream comes without
	 * subtitles: its torrent prepares while they are looked up, and it plays
	 * with them. With no stream, lets the viewer choose one.
	 */
	const start = async (
		ref: EpisodeRef | undefined,
		find: () => Promise<StremioStream | undefined>,
		{ autoResume = false, stepped = false } = {},
	) => {
		const waiting: StremioStream = { name: "" };
		starting.current = waiting;
		show(waiting, ref, autoResume);
		const found = await find().catch(() => undefined);
		if (starting.current !== waiting) return;
		if (!found) {
			starting.current = undefined;
			setPlaying(null);
			onNoStream?.(ref);
			return;
		}
		if (stepped) onEpisodeChange?.(ref as EpisodeRef);
		const lookup = !found.subtitles;
		show(found, ref, autoResume, lookup);
		if (!lookup) {
			starting.current = undefined;
			return;
		}
		const subtitles = await lookupSubtitles(found, ref);
		if (starting.current !== waiting) return;
		starting.current = undefined;
		setPlaying(
			(current) =>
				current && {
					...current,
					stream: { ...found, subtitles },
					subtitlesPending: false,
				},
		);
	};
	const show = (
		stream: StremioStream,
		ref?: EpisodeRef,
		autoResume = false,
		subtitlesPending = false,
	) =>
		setPlaying({
			stream,
			episode: ref,
			autoResume,
			subtitlesPending,
			resumeAt: resumePosition(
				watchRef.current.entries[entryKey(type, id, ref)],
			),
		});
	/** Plays a stream picked from a list, which comes with its subtitles. */
	const play = (stream: StremioStream, ref?: EpisodeRef) => {
		starting.current = undefined;
		show(stream, ref);
	};

	// The title and season, for their stream ids; from the page when loaded.
	const loadTitle = async () =>
		details ?? fetchCached<TitleDetails>(titleKey(type, id, language));
	const streamIdFor = async (ref?: EpisodeRef) =>
		streamIdOf(
			await loadTitle(),
			ref
				? await fetchCached<SeasonDetails>(seasonKey(id, ref.season, language))
				: undefined,
			ref,
		);

	/** The subtitles of a saved stream's movie or episode; none if not found. */
	const lookupSubtitles = async (
		stream: StremioStream,
		ref?: EpisodeRef,
	): Promise<NonNullable<StremioStream["subtitles"]>> => {
		try {
			const streamId = await streamIdFor(ref);
			if (!streamId || !stream.url) return [];
			const { subtitles } = await fetchCatalog<{
				subtitles: NonNullable<StremioStream["subtitles"]>;
			}>(
				`/api/subtitles?${new URLSearchParams({ file: stream.url, id: streamId })}`,
			);
			return subtitles;
		} catch {
			return [];
		}
	};

	/**
	 * The stream for a movie or episode: the one it was played from; else
	 * from its list, the release or quality of `like` (by default the
	 * episode the show was last played at); else the automatic choice.
	 */
	const findStream = async (ref?: EpisodeRef, like?: StremioStream) => {
		const own = watch.entries[entryKey(type, id, ref)]?.stream;
		if (own) return own;
		const streamId = await streamIdFor(ref);
		if (!streamId || !profile) return undefined;
		const list = await fetchCached<StreamList>(
			streamsKey(profile.id, type, streamId),
		);
		const last = ref && watch.titles[watchTitleKey("tv", id)]?.last;
		const similar =
			like ?? (last && watch.entries[entryKey("tv", id, last)]?.stream);
		return (
			(similar && pickNextStream(list.streams, similar)) ||
			(list.autoplay === undefined ? undefined : list.streams[list.autoplay])
		);
	};
	/** Plays a movie or episode where it was left, finding its stream. */
	const resume = (ref?: EpisodeRef) =>
		void start(ref, () => findStream(ref), { autoResume: true });
	// The previous or next episode, like the one playing.
	const stepEpisode = (ref: EpisodeRef) =>
		void start(ref, () => findStream(ref, playing?.stream), {
			autoResume: true,
			stepped: true,
		});

	const reportProgress = (
		position: number,
		duration: number,
		ended: boolean,
		stillPlaying: boolean,
	) => {
		if (!playing) return;
		void saveProgress({
			type,
			id,
			episode: playing.episode,
			seasonEpisodes: regularSeasonEpisodes(details),
			position,
			duration,
			watched: ended,
			stream: parseStream(playing.stream),
			playing: stillPlaying,
		});
	};

	// Stable, so the player does not redo its controls on every render.
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;
	const close = useCallback(() => {
		starting.current = undefined;
		setPlaying(null);
		onCloseRef.current?.();
	}, []);

	const player = playing && (
		<PlayerOverlay
			playerKey={entryKey(type, id, playing.episode)}
			stream={playing.stream}
			subtitlesPending={playing.subtitlesPending}
			title={playerTitle(playing.episode)}
			resumeAt={playing.resumeAt}
			autoResume={playing.autoResume}
			onProgress={reportProgress}
			episodes={
				neighbours && {
					previous: neighbours.previous && playerTitle(neighbours.previous),
					next: neighbours.next && playerTitle(neighbours.next),
					// Offered only for the neighbours there are.
					go: (step) =>
						stepEpisode(
							(step < 0 ? neighbours.previous : neighbours.next) as EpisodeRef,
						),
				}
			}
			onChooseStream={
				onNoStream &&
				(() => {
					setPlaying(null);
					onNoStream(playing.episode);
				})
			}
			onClose={close}
		/>
	);
	return { play, resume, player };
}

/** The first regular season of a show with episodes, else its first. */
function firstSeasonOf(details?: TitleDetails) {
	const seasons = (details?.seasons ?? [])
		.filter((season) => season.episode_count > 0)
		.sort((a, b) => a.season_number - b.season_number);
	return (seasons.find((season) => season.season_number > 0) ?? seasons[0])
		?.season_number;
}

/**
 * What the play button of a title starts: for shows the episode to continue
 * with, else the first of `firstSeason` (by default the first regular season,
 * unknown until `details` load); and whether it resumes.
 */
export function playStart(
	watch: WatchState,
	type: MediaType,
	id: number,
	details?: TitleDetails,
	firstSeason = firstSeasonOf(details),
) {
	const next =
		type === "tv"
			? continueEpisode(watch, id, regularSeasonEpisodes(details))
			: undefined;
	const ref =
		type === "movie"
			? undefined
			: (next ??
				(firstSeason === undefined
					? undefined
					: { season: firstSeason, episode: 1 }));
	return {
		ref,
		continues: Boolean(next),
		resumes:
			resumePosition(watch.entries[entryKey(type, id, ref)]) !== undefined,
	};
}

/** What the play button says for what it starts (see `playStart`). */
export function playLabel(
	t: ReturnType<typeof useLanguage>["t"],
	type: MediaType,
	{ ref, continues, resumes }: ReturnType<typeof playStart>,
) {
	if (type === "movie" || !ref)
		return resumes ? t("Resume watching") : t("Start watching");
	if (!continues) return t("Start S{season} E{episode}", { ...ref });
	return t(
		resumes
			? "Resume S{season} E{episode}"
			: "Continue with S{season} E{episode}",
		{ ...ref },
	);
}

/** The page of a title, opened on an episode for shows. */
export const titlePageHref = (
	type: MediaType,
	id: number,
	episode?: EpisodeRef,
) =>
	episode
		? `/tv/${id}?season=${episode.season}&episode=${episode.episode}`
		: `/${type}/${id}`;

/**
 * Plays a movie or episode away from its page, as soon as it mounts: the
 * stream it was playing, else one like it, else the automatic choice.
 * Opens the title's page at its streams when none is found, so the viewer
 * can choose. `onDone` is called once the player closes or hands over.
 */
export function StartPlayback({
	type,
	id,
	saved,
	episode,
	onDone,
}: {
	type: MediaType;
	id: number;
	/** What the watch history knows, used until the title loads. */
	saved?: WatchTitle;
	episode?: EpisodeRef;
	onDone: () => void;
}) {
	const router = useRouter();
	const { language } = useLanguage();
	// For the player's title.
	const details = useSWR<TitleDetails>(
		titleKey(type, id, language),
		fetchCatalog,
		catalogFetchOptions,
	);
	const { resume, player } = useTitlePlayback({
		type,
		id,
		details: details.data,
		saved,
		onNoStream: (ref = episode) => {
			const href = titlePageHref(type, id, ref);
			router.push(`${href}${href.includes("?") ? "&" : "?"}streams`);
			onDone();
		},
		onClose: onDone,
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: Starts once.
	useEffect(() => resume(episode), []);
	return player;
}
