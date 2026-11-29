"use client";

import useSWR from "swr";
import {
	catalogFetchOptions,
	titleKey,
} from "@/components/catalog/title-playback";
import { useLanguage } from "@/components/language-provider";
import {
	fetchCatalog,
	type MediaType,
	type TitleDetails,
} from "@/lib/media/catalog";
import {
	entryKey,
	regularSeasonEpisodes,
	titleWatch,
	titleKey as watchTitleKey,
} from "@/lib/profiles/watch";
import { useProfiles } from "./profile-provider";
import { useWatchMarks } from "./watch-ui";

/**
 * The progress bar of a movie or show poster, and its watched mark (see
 * `useWatchMarks`). A show's episodes are counted from `details`; without
 * them they are looked up once the show is in the history, or when it is
 * marked watched.
 */
export function useTitleWatch({
	type,
	id,
	name,
	details,
	overview,
	onInfo,
}: {
	type: MediaType;
	id: number;
	/** Shown in its dialogs. */
	name: string;
	details?: TitleDetails;
	/** Its description, shown in the long-press dialog. */
	overview?: string;
	/** Shows more about the title, from an info button beside its mark. */
	onInfo?: () => void;
}) {
	const { language } = useLanguage();
	const { watch, saveProgress, clearWatched, markShowWatched } = useProfiles();
	const key = titleKey("tv", id, language);
	const fetched = useSWR<TitleDetails>(
		type === "tv" && !details && watch.titles[watchTitleKey("tv", id)]
			? key
			: null,
		fetchCatalog,
		catalogFetchOptions,
	);
	const counts =
		type === "tv" ? regularSeasonEpisodes(details ?? fetched.data) : undefined;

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
		const show =
			details ?? fetched.data ?? (await fetchCatalog<TitleDetails>(key));
		const seasonEpisodes = regularSeasonEpisodes(show);
		if (seasonEpisodes) markShowWatched({ id, seasonEpisodes });
	};

	const progress = titleWatch(watch, type, id, counts);
	const { press, marks } = useWatchMarks({
		subject: name,
		watched: progress.watched,
		onMarkWatched: () => void markWatched().catch(() => undefined),
		onMarkUnwatched: () => clearWatched(type, id),
		overview,
		onInfo,
	});
	return { progress, press, marks };
}
