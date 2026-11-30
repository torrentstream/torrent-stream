import { getRuntimeConfig } from "@/lib/config/runtime";
import { changeWatchState, getWatchState } from "@/lib/profiles/storage";
import {
	continueSince,
	regularSeasonEpisodes,
	type SeasonEpisodes,
	titleKey,
} from "@/lib/profiles/watch";
import { isReleased, releaseCutoffDate, type TitleDetails } from "./catalog";
import { DEFAULT_TMDB_API_KEY } from "./tmdb";

/**
 * The aired episodes of each regular season of a show, from TMDB, as the
 * catalog counts them for the browser; undefined when TMDB does not say.
 */
export async function fetchSeasonEpisodes(
	id: number,
	apiKey: string,
): Promise<SeasonEpisodes | undefined> {
	const url = new URL(`https://api.themoviedb.org/3/tv/${id}`);
	url.searchParams.set("api_key", apiKey || DEFAULT_TMDB_API_KEY);
	const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
	if (!response.ok) return undefined;
	const details = (await response.json()) as TitleDetails;
	const cutoff = releaseCutoffDate();
	return regularSeasonEpisodes({
		...details,
		// As the catalog leaves them for the browser.
		seasons: (details.seasons ?? []).filter(
			(season) =>
				season.episode_count > 0 && isReleased(season.air_date, cutoff),
		),
	});
}

/** Shows looked up on TMDB at once. */
const lookupsAtOnce = 5;
/** A show TMDB had no counts for is not asked about again within this. */
const missRetry = 24 * 60 * 60 * 1000;

declare global {
	var tmdbCountMisses: Map<number, number> | undefined;
}
// When each show TMDB had no counts for may be asked about again.
global.tmdbCountMisses ??= new Map();
const countMisses = global.tmdbCountMisses;

/**
 * Saves the episode counts of the profile's shows in "Continue watching"
 * range that have none, such as those from Trakt: without them, whether a
 * next episode aired is known only once the browser asks TMDB, after the
 * page shows.
 */
export async function fillSeasonEpisodes(profileId: string, now: number) {
	const { continueWatchingDays, tmdbApiKey } =
		getRuntimeConfig(profileId).config;
	const since = continueSince(continueWatchingDays, now);
	const ids = Object.values(getWatchState(profileId).titles)
		.filter(
			(title) =>
				title.type === "tv" &&
				!title.seasonEpisodes &&
				!title.hidden &&
				(since === undefined || title.updatedAt >= since) &&
				now >= (countMisses.get(title.id) ?? 0),
		)
		.map((title) => title.id);
	const found: [number, SeasonEpisodes][] = [];
	for (let start = 0; start < ids.length; start += lookupsAtOnce) {
		const batch = ids.slice(start, start + lookupsAtOnce);
		const counts = await Promise.all(
			batch.map((id) =>
				fetchSeasonEpisodes(id, tmdbApiKey).catch(() => undefined),
			),
		);
		counts.forEach((count, index) => {
			if (count) found.push([batch[index], count]);
			else countMisses.set(batch[index], now + missRetry);
		});
	}
	if (!found.length) return;
	changeWatchState(profileId, (state) => {
		for (const [id, seasonEpisodes] of found) {
			const key = titleKey("tv", id);
			const title = state.titles[key];
			if (title && !title.seasonEpisodes)
				state.titles[key] = { ...title, seasonEpisodes };
		}
	});
}
