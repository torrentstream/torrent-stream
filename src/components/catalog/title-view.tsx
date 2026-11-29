"use client";

import { Film, Layers, Play, Star } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useId, useLayoutEffect, useRef, useState } from "react";
import useSWR from "swr";
import { useLanguage } from "@/components/language-provider";
import { useProfiles } from "@/components/profiles/profile-provider";
import { useTitleWatch } from "@/components/profiles/title-watch";
import { longPressClass } from "@/components/profiles/watch-actions";
import { ProgressBar, useWatchMarks } from "@/components/profiles/watch-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/i18n";
import {
	type Episode,
	fetchCatalog,
	imageUrl,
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
	progressShare,
	regularSeasonEpisodes,
	resumePosition,
	type SeasonEpisodes,
	type WatchEntry,
	type WatchState,
} from "@/lib/profiles/watch";
import { FilterSelect } from "./filter-select";
import { LoadError } from "./load-state";
import {
	StreamHeadingSkeleton,
	StreamListSkeleton,
	StreamPicker,
} from "./stream-picker";
import { TextDialog } from "./text-dialog";
import {
	catalogFetchOptions,
	fetchShared,
	type StreamList,
	seasonKey,
	sortedEpisodes,
	streamIdOf,
	streamImdbId,
	streamListOptions,
	streamsKey,
	titleKey,
	useTitlePlayback,
} from "./title-playback";

const heroClass =
	"grid grid-cols-1 gap-6 pt-16 md:min-h-[32rem] md:grid-cols-[12rem_minmax(0,1fr)] md:items-end md:gap-x-8 md:pt-24 lg:grid-cols-[14rem_minmax(0,1fr)]";
const posterClass = "mx-auto w-48 rounded-lg sm:w-52 md:mx-0 md:w-full";
const sectionClass = "space-y-6";
const episodesHeaderClass = "flex items-center justify-between gap-4";
const episodeGridClass =
	"grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
const episodeCardClass =
	"flex min-w-0 flex-col overflow-hidden rounded-xl border shadow-xs";

/**
 * What the play button starts: for shows the episode to continue with, else
 * the first of `firstSeason`; and whether it resumes.
 */
function playStart(
	watch: WatchState,
	type: MediaType,
	id: number,
	seasonEpisodes?: SeasonEpisodes,
	firstSeason?: number,
) {
	const next =
		type === "tv" ? continueEpisode(watch, id, seasonEpisodes) : undefined;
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
function playLabel(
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

/**
 * Placeholder for a whole title page: the poster and details, followed by the
 * section the title's type opens with (episodes of a show, streams of a movie).
 */
function TitleSkeleton({ type, id }: { type: MediaType; id: number }) {
	const { t } = useLanguage();
	const { watch } = useProfiles();
	return (
		<>
			<section aria-hidden="true" className="relative isolate">
				<div className={heroClass}>
					<Skeleton className={`${posterClass} aspect-[2/3]`} />
					<div className="min-w-0 flex-1">
						<div className="flex h-8 items-center sm:h-10">
							<Skeleton className="h-6 w-2/3 max-w-md sm:h-8" />
						</div>
						<div className="mt-4 flex flex-wrap gap-2">
							{["w-12", "w-12", "w-16", "w-20", "w-16"].map((width, i) => (
								<Skeleton
									// biome-ignore lint/suspicious/noArrayIndexKey: Static placeholders.
									key={i}
									className={`h-5 rounded-4xl ${width}`}
								/>
							))}
						</div>
						<div className="mt-6 max-w-3xl">
							{["w-full", "w-full", "w-full", "w-3/5"].map((width, i) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: Static placeholders.
								<div key={i} className="flex h-7 items-center">
									<Skeleton className={`h-3.5 ${width}`} />
								</div>
							))}
						</div>
						{/* The play button's own label, unseen, gives it its size. */}
						<Skeleton className="mt-6 flex h-10 w-full items-center justify-center gap-1.5 border border-transparent px-2.5 text-sm font-medium text-transparent select-none sm:inline-flex sm:w-auto">
							<Play className="size-4" />
							{playLabel(t, type, playStart(watch, type, id, undefined, 1))}
						</Skeleton>
					</div>
				</div>
			</section>
			<section aria-hidden="true" className={sectionClass}>
				{type === "tv" ? (
					<>
						<div className={episodesHeaderClass}>
							<Skeleton className="h-6 w-24" />
							<Skeleton className="h-11 w-36 rounded-full" />
						</div>
						<EpisodeGridSkeleton count={12} />
					</>
				) : (
					<>
						<StreamHeadingSkeleton />
						<StreamListSkeleton />
					</>
				)}
			</section>
		</>
	);
}

/** Placeholder episode cards: a still, the name, the air date and two synopsis lines. */
function EpisodeGridSkeleton({ count }: { count: number }) {
	return (
		<div aria-hidden="true" className={episodeGridClass}>
			{Array.from({ length: count }, (_, i) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: Static placeholders.
				<div key={i} className={`${episodeCardClass} bg-card`}>
					<Skeleton className="aspect-video w-full rounded-none" />
					<div className="min-w-0 flex-1 p-4">
						<div className="flex h-6 items-center">
							<Skeleton className="h-4 w-2/3" />
						</div>
						<div className="mt-1 flex h-4 items-center">
							<Skeleton className="h-3 w-1/3" />
						</div>
						<div className="mt-2 flex h-6 items-center">
							<Skeleton className="h-3.5 w-full" />
						</div>
						<div className="flex h-6 items-center">
							<Skeleton className="h-3.5 w-4/5" />
						</div>
					</div>
				</div>
			))}
		</div>
	);
}

export function TitleView({ type, id }: { type: MediaType; id: string }) {
	const { language } = useLanguage();
	const {
		data: title,
		error,
		mutate,
	} = useSWR<TitleDetails>(
		titleKey(type, Number(id), language),
		fetchCatalog,
		catalogFetchOptions,
	);
	return (
		<div className="space-y-6">
			{error ? (
				<LoadError error={error} retry={() => mutate()} />
			) : !title ? (
				<TitleSkeleton type={type} id={Number(id)} />
			) : (
				<TitleContent title={title} type={type} />
			)}
		</div>
	);
}

function TitleContent({
	title,
	type,
}: {
	title: TitleDetails;
	type: MediaType;
}) {
	const { t, language } = useLanguage();
	const { profile, watch, saveProgress, clearWatched } = useProfiles();
	const searchParams = useSearchParams();
	const seasons = (title.seasons || []).filter(
		(season) => season.episode_count > 0,
	);
	seasons.sort((a, b) => a.season_number - b.season_number);
	// A link may ask for an episode (?season=2&episode=5), e.g. "Continue watching".
	const linked = parseLinkedEpisode(searchParams, seasons);
	// Aired episodes of each regular season, to tell how far into the show.
	const seasonEpisodes =
		type === "tv" ? regularSeasonEpisodes(title) : undefined;
	// Opens on the linked season, else the one being watched, else the latest.
	const [season, setSeason] = useState(() => {
		const watching =
			type === "tv"
				? continueEpisode(watch, title.id, seasonEpisodes)?.season
				: undefined;
		return (
			linked?.season ??
			seasons.find((item) => item.season_number === watching)?.season_number ??
			seasons.at(-1)?.season_number
		);
	});
	const streamsRef = useRef<HTMLElement>(null);
	// The episode picked, shown while its season is.
	const [selected, setSelected] = useState(linked);
	const episodes = useSWR<SeasonDetails>(
		type === "tv" && season !== undefined
			? seasonKey(title.id, season, language)
			: null,
		fetchCatalog,
		catalogFetchOptions,
	);
	const seasonEpisodeList = sortedEpisodes(episodes.data);
	const episode =
		selected && selected.season === season
			? seasonEpisodeList.find(
					(item) => item.episode_number === selected.episode,
				)
			: undefined;

	// How to scroll to the streams once they are there: a link with ?streams
	// opens the page at them, an episode picked here glides to them.
	const scrollTo = useRef<ScrollBehavior | null>(
		searchParams.has("streams") ? "instant" : null,
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: The streams appear with the episode.
	useLayoutEffect(() => {
		const behavior = scrollTo.current;
		if (!behavior || !streamsRef.current) return;
		scrollTo.current = null;
		streamsRef.current.scrollIntoView({ behavior, block: "start" });
	}, [selected, episode]);
	const selectEpisode = (ref: EpisodeRef) => {
		scrollTo.current = glide();
		setSeason(ref.season);
		setSelected({ ...ref });
	};

	const imdbId = streamImdbId(title, episodes.data);
	const streamId =
		type === "movie"
			? streamIdOf(title, episodes.data)
			: episode && selected
				? streamIdOf(title, episodes.data, selected)
				: undefined;
	const streams = useSWR<StreamList>(
		streamId && profile ? streamsKey(profile.id, type, streamId) : null,
		fetchShared,
		streamListOptions,
	);
	const name = titleName(title);
	const year = titleYear(title);
	/** Shows the streams of a movie or episode, to choose one. */
	const chooseStreamFor = (ref?: EpisodeRef) => {
		if (ref) selectEpisode(ref);
		else
			streamsRef.current?.scrollIntoView({
				behavior: glide(),
				block: "start",
			});
	};
	const { play, resume, player } = useTitlePlayback({
		type,
		id: title.id,
		details: title,
		onEpisodeChange: selectEpisode,
		onNoStream: chooseStreamFor,
	});

	const markEpisodeWatched = (ref: EpisodeRef) =>
		void saveProgress({
			type,
			id: title.id,
			episode: ref,
			seasonEpisodes,
			position: 0,
			duration: watch.entries[entryKey("tv", title.id, ref)]?.duration ?? 0,
			watched: true,
			byHand: true,
		});
	// The whole description, from the info button on the poster.
	const [aboutOpen, setAboutOpen] = useState(false);
	const poster = useTitleWatch({
		type,
		id: title.id,
		name,
		details: title,
		overview: title.overview,
		onInfo: title.overview ? () => setAboutOpen(true) : undefined,
	});

	// Where "Start watching" begins a show: the first regular season.
	const firstSeason =
		seasons.find((item) => item.season_number > 0) ?? seasons[0];
	const start = playStart(
		watch,
		type,
		title.id,
		seasonEpisodes,
		firstSeason?.season_number,
	);

	return (
		<>
			{player}
			<section className="relative isolate">
				{title.backdrop_path && (
					<div className="pointer-events-none absolute -top-4 -bottom-20 left-1/2 -z-10 w-screen -translate-x-1/2 overflow-hidden [mask-image:linear-gradient(to_bottom,black_0%,black_40%,transparent_100%)] sm:-top-6">
						{/* biome-ignore lint/performance/noImgElement: TMDB serves optimized backdrop sizes. */}
						<img
							src={imageUrl(title.backdrop_path, "w1280")}
							alt=""
							className="absolute inset-0 size-full object-cover object-center opacity-60"
						/>
						<div className="absolute inset-0 bg-gradient-to-r from-background/80 via-background/50 to-background/20" />
					</div>
				)}
				<div className={heroClass}>
					<div
						{...poster.press}
						className={`${posterClass} group/watch relative overflow-hidden shadow-xl ${longPressClass}`}
					>
						{title.poster_path ? (
							/* biome-ignore lint/performance/noImgElement: TMDB serves optimized poster sizes. */ <img
								src={imageUrl(title.poster_path, "w342")}
								alt=""
								className="block aspect-[2/3] w-full rounded-lg border object-cover"
							/>
						) : (
							<div className="flex aspect-[2/3] w-full items-center justify-center rounded-lg border bg-secondary">
								<Film className="size-12 text-muted-foreground" />
							</div>
						)}
						<ProgressBar
							share={poster.progress.share}
							watched={poster.progress.watched}
							className="inset-x-px bottom-px rounded-b-lg"
						/>
						{poster.marks}
					</div>
					<div className="min-w-0 flex-1">
						<h1 className="text-2xl font-bold tracking-tight sm:text-4xl">
							{name}
						</h1>
						<div className="mt-4 flex flex-wrap gap-2">
							{year && (
								<Badge variant="outline" className="bg-background/20">
									{year}
								</Badge>
							)}
							{title.vote_average > 0 && (
								<Badge
									variant="outline"
									className="bg-background/20"
									aria-label={t("Rating {rating} out of 10", {
										rating: title.vote_average.toFixed(1),
									})}
								>
									<Star className="text-amber-400" />
									{title.vote_average.toFixed(1)}
								</Badge>
							)}
							{title.runtime ? (
								<Badge variant="outline" className="bg-background/20">
									{t("{minutes} min", { minutes: title.runtime })}
								</Badge>
							) : null}
							{title.genres.map((genre) => (
								<Badge
									key={genre.id}
									variant="outline"
									className="bg-background/20"
								>
									{genre.name}
								</Badge>
							))}
						</div>
						<p className="mt-6 line-clamp-4 max-w-3xl text-sm leading-7 text-foreground/80">
							{title.overview || t("No synopsis available.")}
						</p>
						{title.overview && (
							<TextDialog
								open={aboutOpen}
								onOpenChange={setAboutOpen}
								title={name}
								text={title.overview}
							/>
						)}
						{(type === "movie" || start.ref) && (
							<div className="mt-6 flex flex-wrap items-center gap-3">
								<Button
									size="lg"
									className="w-full sm:w-auto"
									onClick={() => resume(start.ref)}
								>
									<Play className="fill-current" />
									{playLabel(t, type, start)}
								</Button>
							</div>
						)}
					</div>
				</div>
			</section>
			{type === "tv" && (
				<section className={sectionClass}>
					{!seasons.length ? (
						<p className="py-6 text-muted-foreground">
							{t("No episodes are available yet.")}
						</p>
					) : (
						<>
							<div className={episodesHeaderClass}>
								<div className="flex items-center gap-3">
									<h2 className="text-xl font-semibold">{t("Episodes")}</h2>
									{episodes.data && (
										<Badge
											variant="secondary"
											aria-label={t("{count} episodes", {
												count: episodes.data.episodes.length,
											})}
										>
											{episodes.data.episodes.length}
										</Badge>
									)}
								</div>
								<FilterSelect
									icon={Layers}
									aria-label={t("Season")}
									value={season}
									onChange={(event) => setSeason(Number(event.target.value))}
								>
									{seasons.map((item) => (
										<option key={item.season_number} value={item.season_number}>
											{item.name}
										</option>
									))}
								</FilterSelect>
							</div>
							{episodes.error ? (
								<LoadError
									error={episodes.error}
									retry={() => episodes.mutate()}
								/>
							) : !episodes.data ? (
								<EpisodeGridSkeleton
									count={
										seasons.find((item) => item.season_number === season)
											?.episode_count || 12
									}
								/>
							) : !episodes.data.episodes.length ? (
								<p className="py-6 text-muted-foreground">
									{t("No episodes in this season yet.")}
								</p>
							) : (
								<div key={season} className={episodeGridClass}>
									{seasonEpisodeList.map((item) => {
										const ref = {
											season: season ?? 0,
											episode: item.episode_number,
										};
										return (
											<EpisodeCard
												key={item.id}
												item={item}
												subject={`${t("S{season} E{episode}", { ...ref })} · ${item.name}`}
												entry={watch.entries[entryKey("tv", title.id, ref)]}
												selected={episode?.id === item.id}
												onSelect={() => selectEpisode(ref)}
												onPlay={() => resume(ref)}
												onMarkWatched={() => markEpisodeWatched(ref)}
												onMarkUnwatched={() =>
													clearWatched(type, title.id, ref)
												}
											/>
										);
									})}
								</div>
							)}
						</>
					)}
				</section>
			)}
			{(type === "movie" || episode) && (
				<section
					ref={streamsRef}
					className="space-y-6 scroll-mt-24"
					aria-label={t("Streams")}
				>
					<StreamPicker
						key={streamId}
						imdbId={imdbId}
						data={streams.data}
						error={streams.error}
						retry={() => streams.mutate()}
						onPlay={(stream) => play(stream, selected)}
					/>
				</section>
			)}
		</>
	);
}

/** Smooth scrolling, unless reduced motion is asked for. */
const glide = (): ScrollBehavior =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches
		? "instant"
		: "smooth";

function parseLinkedEpisode(
	params: URLSearchParams,
	seasons: { season_number: number }[],
): EpisodeRef | undefined {
	const season = Number(params.get("season"));
	const episode = Number(params.get("episode"));
	if (!Number.isSafeInteger(season) || !Number.isSafeInteger(episode))
		return undefined;
	if (episode < 1 || !seasons.some((item) => item.season_number === season))
		return undefined;
	return { season, episode };
}

/** An episode in the grid: picks its streams, with its progress and watched mark. */
function EpisodeCard({
	item,
	subject,
	entry,
	selected,
	onSelect,
	onPlay,
	onMarkWatched,
	onMarkUnwatched,
}: {
	item: Episode;
	subject: string;
	entry: WatchEntry | undefined;
	selected: boolean;
	/** Shows its streams, to choose one. */
	onSelect: () => void;
	/** Plays it at once, its stream chosen as the play button does. */
	onPlay: () => void;
	onMarkWatched: () => void;
	onMarkUnwatched: () => void;
}) {
	const { t, language } = useLanguage();
	const [textOpen, setTextOpen] = useState(false);
	const cardId = useId();
	const { press, marks } = useWatchMarks({
		subject,
		watched: Boolean(entry?.watched),
		onMarkWatched,
		onMarkUnwatched,
		onPlay,
		overview: item.overview,
		// The whole description, as the card has room for two lines.
		onInfo: item.overview ? () => setTextOpen(true) : undefined,
	});
	return (
		<div className="group/watch relative min-w-0">
			<button
				type="button"
				aria-pressed={selected}
				// Its name and date, not the whole synopsis.
				aria-labelledby={`${cardId}-name`}
				aria-describedby={`${cardId}-date`}
				{...press}
				onClick={onSelect}
				className={`group ${episodeCardClass} ${longPressClass} h-full w-full text-left transition hover:border-foreground/30 ${selected ? "border-foreground/40 bg-accent" : "bg-card"}`}
			>
				<span className="relative block aspect-video w-full overflow-hidden bg-secondary">
					{item.still_path ? (
						/* biome-ignore lint/performance/noImgElement: TMDB serves optimized episode stills. */ <img
							src={imageUrl(item.still_path, "w500")}
							alt=""
							loading="lazy"
							draggable={false}
							className="size-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-[1.03]"
						/>
					) : (
						<Film className="absolute left-1/2 top-1/2 size-8 -translate-x-1/2 -translate-y-1/2 text-muted-foreground" />
					)}
					<Badge
						variant="secondary"
						className="absolute bottom-3 left-3 bg-black/75 text-white"
					>
						{t("Episode {number}", { number: item.episode_number })}
					</Badge>
					{typeof item.vote_average === "number" && item.vote_average > 0 && (
						<Badge
							variant="secondary"
							className="absolute bottom-3 right-3 bg-black/75 text-white"
							aria-label={t("Rating {rating} out of 10", {
								rating: item.vote_average.toFixed(1),
							})}
						>
							<Star className="size-3 fill-amber-300 text-amber-300" />
							{item.vote_average.toFixed(1)}
						</Badge>
					)}
					<ProgressBar share={progressShare(entry)} watched={entry?.watched} />
				</span>
				<span className="block min-w-0 flex-1 p-4">
					<span id={`${cardId}-name`} className="block font-medium">
						{item.name}
					</span>
					<span
						id={`${cardId}-date`}
						className="mt-1 block text-xs text-muted-foreground"
					>
						{formatDate(item.air_date, language) || t("Air date TBA")}
						{item.runtime
							? ` · ${t("{minutes} min", { minutes: item.runtime })}`
							: ""}
					</span>
					<span className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">
						{item.overview || t("No synopsis available.")}
					</span>
				</span>
			</button>
			{marks}
			{item.overview && (
				<TextDialog
					open={textOpen}
					onOpenChange={setTextOpen}
					title={subject}
					text={item.overview}
				/>
			)}
		</div>
	);
}
