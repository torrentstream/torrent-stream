"use client";

import { useState } from "react";
import useSWR from "swr";
import {
	catalogFetchOptions,
	playLabel,
	playStart,
	StartPlayback,
	titleKey,
} from "@/components/catalog/title-playback";
import { useLanguage } from "@/components/language-provider";
import {
	fetchCatalog,
	type MediaType,
	type TitleDetails,
} from "@/lib/media/catalog";
import {
	type EpisodeRef,
	entryKey,
	regularSeasonEpisodes,
	titleWatch,
	titleKey as watchTitleKey,
} from "@/lib/profiles/watch";
import { useProfiles } from "./profile-provider";
import { useCardActions } from "./watch-ui";

/**
 * The progress bar of a movie or show poster, and its actions (see
 * `useCardActions`): a button in the corner and a long press both open
 * a dialog with its description, a play button and its watched mark.
 *
 * A show's episodes are counted from `details`; without them they are looked
 * up once the show is in the history, its dialog opens, or it is marked
 * watched. Without `play`, the dialog plays it as the title page would.
 */
export function useTitleWatch({
	type,
	id,
	name,
	details,
	overview,
	play,
}: {
	type: MediaType;
	id: number;
	/** Shown in its dialogs. */
	name: string;
	details?: TitleDetails;
	/** Its description, shown in the dialog. */
	overview?: string;
	/** The dialog's play button, when the page has its own. */
	play?: { label: string; onClick: () => void };
}) {
	const { t, language } = useLanguage();
	const { watch, saveProgress, clearWatched, markShowWatched } = useProfiles();
	// Its dialog has been opened, so its play button needs the show's seasons.
	const [opened, setOpened] = useState(false);
	// What its own play button started; the player shows while set.
	const [playing, setPlaying] = useState<{ episode?: EpisodeRef }>();
	const key = titleKey("tv", id, language);
	const fetched = useSWR<TitleDetails>(
		type === "tv" &&
			!details &&
			(watch.titles[watchTitleKey("tv", id)] || (opened && !play))
			? key
			: null,
		fetchCatalog,
		catalogFetchOptions,
	);
	const show = details ?? fetched.data;
	const counts = type === "tv" ? regularSeasonEpisodes(show) : undefined;

	const markWatched = async () => {
		if (type === "movie") {
			await saveProgress({
				type,
				id,
				position: 0,
				duration: watch.entries[entryKey("movie", id)]?.duration ?? 0,
				watched: true,
				byHand: true,
			});
			return;
		}
		const seasonEpisodes = regularSeasonEpisodes(
			show ?? (await fetchCatalog<TitleDetails>(key)),
		);
		if (seasonEpisodes) markShowWatched({ id, seasonEpisodes });
	};

	// A show's start is known once its seasons are.
	const start = playStart(watch, type, id, show);
	const ownPlay =
		type === "movie" || start.ref
			? {
					label: playLabel(t, type, start),
					onClick: () => setPlaying({ episode: start.ref }),
				}
			: undefined;
	const playButton = play ?? ownPlay;

	const progress = titleWatch(watch, type, id, counts);
	const { press, actions } = useCardActions({
		title: name,
		description: overview || undefined,
		marks: type === "tv" ? "show" : undefined,
		onMarkWatched: progress.watched
			? undefined
			: () => void markWatched().catch(() => undefined),
		onMarkUnwatched: progress.watched
			? () => clearWatched(type, id)
			: undefined,
		onPlay: playButton?.onClick,
		playLabel: playButton?.label,
		// Until a show's seasons load, a busy button holds the play button's place.
		playPending: !playButton && fetched.isLoading,
		onOpen: () => setOpened(true),
	});
	return {
		progress,
		press,
		actions: (
			<>
				{actions}
				{playing && (
					<StartPlayback
						type={type}
						id={id}
						episode={playing.episode}
						onDone={() => setPlaying(undefined)}
					/>
				)}
			</>
		),
	};
}
