"use client";

import { Film } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import useSWR from "swr";
import { posterGridClass } from "@/components/catalog/grid";
import {
	catalogFetchOptions,
	titleKey as catalogTitleKey,
	fetchCached,
	StartPlayback,
	seasonKey,
	titlePageHref,
} from "@/components/catalog/title-playback";
import { useLanguage } from "@/components/language-provider";
import { Skeleton } from "@/components/ui/skeleton";
import {
	fetchCatalog,
	imageUrl,
	type SeasonDetails,
	type TitleDetails,
	titleName,
} from "@/lib/media/catalog";
import {
	type ContinueItem,
	caughtUpShows,
	continueSince,
	continueWatching,
	regularSeasonEpisodes,
	resumePosition,
	type WatchType,
} from "@/lib/profiles/watch";
import { useProfiles } from "./profile-provider";
import { longPressClass } from "./watch-actions";
import { ProgressBar, useCardActions } from "./watch-ui";

const itemKey = (item: ContinueItem) => `${item.title.type}-${item.title.id}`;

/** The profile's unfinished movies and shows, newest first. */
/**
 * What the profile can continue, newest first. Shows watched up to their
 * last known episode are asked whether more aired (kept for their cards).
 */
export function useContinueItems() {
	const { language } = useLanguage();
	const { watch, continueWatchingDays } = useProfiles();
	const since = continueSince(continueWatchingDays, Date.now());
	const caughtUp = caughtUpShows(watch, since);
	const fresh = useSWR(
		caughtUp.length ? ["caught-up", language, ...caughtUp] : null,
		async () =>
			Object.fromEntries(
				await Promise.all(
					caughtUp.map(async (id) => [
						id,
						regularSeasonEpisodes(
							await fetchCached<TitleDetails>(
								catalogTitleKey("tv", id, language),
							),
						),
					]),
				),
			),
		catalogFetchOptions,
	);
	return continueWatching(watch, fresh.data, since);
}

export function ContinueWatching({ type }: { type?: WatchType }) {
	const { t } = useLanguage();
	const [active, setActive] = useState<ContinueItem>();
	const items = useContinueItems().filter(
		(item) => !type || item.title.type === type,
	);
	if (!items.length && !active) return null;
	return (
		<section aria-labelledby="continue-watching" className="space-y-3">
			{active && (
				<ContinuePlayback item={active} onDone={() => setActive(undefined)} />
			)}
			{items.length > 0 && (
				<>
					{/* Takes the focus from a card removed from the row. */}
					<h2
						id="continue-watching"
						tabIndex={-1}
						className="text-xl font-semibold outline-none"
					>
						{t("Continue watching")}
					</h2>
					<ul className={posterGridClass}>
						{items.map((item) => (
							<li key={itemKey(item)} className="group/watch relative min-w-0">
								<ContinueCard item={item} onPlay={() => setActive(item)} />
							</li>
						))}
					</ul>
				</>
			)}
		</section>
	);
}

/**
 * Plays a "Continue watching" item: the stream it was playing, or for an
 * episode not started yet, the same release or quality as the one before it
 * (see `StartPlayback`).
 */
function ContinuePlayback({
	item,
	onDone,
}: {
	item: ContinueItem;
	onDone: () => void;
}) {
	const { title, episode } = item;
	return (
		<StartPlayback
			type={title.type}
			id={title.id}
			saved={title}
			episode={episode}
			onDone={onDone}
		/>
	);
}

function ContinueCard({
	item,
	onPlay,
}: {
	item: ContinueItem;
	onPlay: () => void;
}) {
	const { t, language } = useLanguage();
	const { hideTitle, saveProgress } = useProfiles();
	const { title, episode, entry } = item;
	const href = titlePageHref(title.type, title.id, episode);
	// The name and pictures, from TMDB.
	const details = useSWR<TitleDetails>(
		catalogTitleKey(title.type, title.id, language),
		fetchCatalog,
		catalogFetchOptions,
	);
	const season = useSWR<SeasonDetails>(
		episode ? seasonKey(title.id, episode.season, language) : null,
		fetchCatalog,
		catalogFetchOptions,
	);
	const name = details.data ? titleName(details.data) : "";
	const episodeDetails =
		episode &&
		season.data?.episodes.find(
			(item) => item.episode_number === episode.episode,
		);
	const still = episodeDetails?.still_path;
	// The episode's own summary, or the show's while it has none.
	const summary = episodeDetails?.overview || details.data?.overview;
	const picture = still
		? imageUrl(still, "w500")
		: imageUrl(details.data?.backdrop_path ?? null, "w780");
	const position = resumePosition(entry);
	const minutesLeft =
		entry && position !== undefined
			? Math.max(1, Math.round((entry.duration - position) / 60))
			: undefined;
	const share =
		entry && position !== undefined && entry.duration > 0
			? position / entry.duration
			: undefined;
	const episodeLabel = episode
		? t("S{season} E{episode}", { ...episode })
		: undefined;
	const detail = [
		episodeLabel &&
			(entry ? episodeLabel : `${t("Up next")} · ${episodeLabel}`),
		minutesLeft && t("{minutes} min left", { minutes: minutesLeft }),
	]
		.filter(Boolean)
		.join(" · ");
	const subject = episodeLabel ? `${name} · ${episodeLabel}` : name;

	// To the row's heading; with the row gone, to the search below it.
	const focusRow = () =>
		requestAnimationFrame(() =>
			(
				document.getElementById("continue-watching") ??
				document.querySelector<HTMLElement>("main input")
			)?.focus(),
		);
	// Hidden until it is played again; its progress stays.
	const removeFromRow = () => {
		hideTitle(title.type, title.id);
		focusRow();
	};
	// The movie leaves the row; a show moves on to the episode after.
	const markWatched = () => {
		void saveProgress({
			type: title.type,
			id: title.id,
			episode,
			seasonEpisodes: details.data
				? regularSeasonEpisodes(details.data)
				: undefined,
			position: 0,
			duration: entry?.duration ?? 0,
			watched: true,
			byHand: true,
		});
		focusRow();
	};
	const detailId = useId();

	// A long touch, or the corner button, opens the actions instead of playing.
	const { press, actions } = useCardActions({
		title: name,
		detail,
		description: summary || undefined,
		info: {
			href,
			label: t(title.type === "tv" ? "Go to show" : "Go to movie"),
		},
		marks: episode ? "episode" : undefined,
		onMarkWatched: markWatched,
		onRemove: removeFromRow,
	});

	return (
		<>
			{/* Plays on click; the address is the title page, for the browser's own menu. */}
			<Link
				href={href}
				{...press}
				onClick={(event) => {
					event.preventDefault();
					onPlay();
				}}
				// Named once its name is there; a skeleton reads as busy.
				aria-label={name ? t("Play {title}", { title: subject }) : undefined}
				aria-describedby={name ? detailId : undefined}
				className={`group block rounded-xl ${longPressClass} focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-400`}
			>
				<span className="relative mb-2 block aspect-video overflow-hidden rounded-xl border bg-secondary transition group-hover:border-foreground/30">
					{picture ? (
						/* biome-ignore lint/performance/noImgElement: Responsive TMDB CDN images. */ <img
							src={picture}
							alt=""
							loading="lazy"
							draggable={false}
							className="size-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-[1.03]"
						/>
					) : (
						details.data && (
							<span className="flex size-full items-center justify-center">
								<Film className="size-8 text-muted-foreground" />
							</span>
						)
					)}
					<ProgressBar share={share} />
				</span>
				{/* Both lines wait for the name, so they appear together. */}
				{name ? (
					<>
						<span className="block truncate text-sm font-semibold">{name}</span>
						<span
							id={detailId}
							className="mt-0.5 block truncate text-xs text-muted-foreground"
						>
							{detail}
						</span>
					</>
				) : (
					<>
						<span className="flex h-5 items-center">
							<Skeleton className="h-3.5 w-3/4" />
						</span>
						<span className="mt-0.5 flex h-4 items-center">
							<Skeleton className="h-3 w-1/2" />
						</span>
					</>
				)}
			</Link>
			{actions}
		</>
	);
}
