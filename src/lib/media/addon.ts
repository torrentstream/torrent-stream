// The catalogs and details (meta) of the Stremio add-on, from TMDB in the
// profile's language. Titles go by IMDb id, as Stremio and its add-ons do, so
// titles without one are left out.

import { type Language, translate } from "@/lib/i18n";
import {
	type CatalogResults,
	type CatalogTitle,
	type Episode,
	imageUrl,
	isReleased,
	type MediaType,
	type TitleDetails,
	titleName,
	titleYear,
} from "./catalog";
import { buildTmdbUrl, type CatalogRequest } from "./tmdb";
import {
	fetchTmdb,
	fetchTmdbJson,
	fillMissingFromEnglish,
	releasedTitles,
} from "./tmdb-fetch";

export type AddonType = "movie" | "series";

export const addonTypes: AddonType[] = ["movie", "series"];

export const isAddonType = (value: string): value is AddonType =>
	(addonTypes as string[]).includes(value);

const mediaType = (type: AddonType): MediaType =>
	type === "series" ? "tv" : "movie";

/** The catalogs, in the order of the app's sort menu. */
const sorts = ["trending", "popular", "newest", "rating"] as const;
type AddonSort = (typeof sorts)[number];

const sortNames: Record<AddonSort, string> = {
	trending: "Trending",
	popular: "Popular",
	newest: "Newest",
	rating: "Top rated",
};

/** Titles in each answer, as many as a TMDB page holds. */
export const pageSize = 20;
/** TMDB serves no page past this. */
const lastPage = 500;
/** Links between TMDB and IMDb ids do not change. */
const idLifetime = 30 * 24 * 60 * 60;
const genreLifetime = 24 * 60 * 60;

/**
 * The catalogs of the manifest: each sort for movies and shows, all but
 * Trending with a genre filter (TMDB has none for it), and search, which
 * Stremio does not show on its home screen.
 */
export function addonCatalogs(
	language: Language,
	genres: Record<AddonType, string[]>,
) {
	return [
		...sorts.flatMap((sort) =>
			addonTypes.map((type) => ({
				type,
				id: sort,
				name: translate(sortNames[sort], language),
				extra: [
					...(sort !== "trending" && genres[type].length
						? [{ name: "genre", options: genres[type] }]
						: []),
					{ name: "skip" },
				],
			})),
		),
		...addonTypes.map((type) => ({
			type,
			id: "search",
			name: translate("Search", language),
			extra: [{ name: "search", isRequired: true }],
		})),
	];
}

export interface CatalogPath {
	id: AddonSort | "search";
	genre?: string;
	search?: string;
	skip: number;
}

/**
 * Reads a catalog request's path after its type: "popular.json", or
 * "popular/genre=Drama&skip=20.json" with its extra still URL-encoded.
 */
export function parseCatalogPath(path: string): CatalogPath | undefined {
	const parts = path.replace(/\.json$/, "").split("/");
	if (parts.length > 2) return undefined;
	const [id, extra = ""] = parts;
	if (id !== "search" && !(sorts as readonly string[]).includes(id))
		return undefined;
	let params: URLSearchParams;
	try {
		params = new URLSearchParams(extra);
	} catch {
		return undefined;
	}
	const skip = params.get("skip") ?? "0";
	const genre = params.get("genre") || undefined;
	const search = params.get("search")?.trim() || undefined;
	if (!/^\d{1,5}$/.test(skip)) return undefined;
	if (id === "search" ? !search || search.length > 200 : search)
		return undefined;
	if (genre && (id === "search" || id === "trending")) return undefined;
	return { id: id as CatalogPath["id"], genre, search, skip: Number(skip) };
}

interface Page<T> {
	items: T[];
	totalPages: number;
}

/**
 * The titles from `skip` on, `size` of them. Stremio and Nuvio ask for the
 * next titles by how many they have, and pages hold fewer than a full TMDB
 * page once unreleased titles and those without an IMDb id are left out, so
 * the pages before are counted too (they are cached).
 */
export async function catalogWindow<T>(
	skip: number,
	size: number,
	fetchPage: (page: number) => Promise<Page<T>>,
	key: (item: T) => string = String,
): Promise<T[]> {
	const wanted = skip + size;
	// The pages that would hold that many titles were they full.
	const first = Math.min(Math.ceil(wanted / pageSize), lastPage);
	const pages = await Promise.all(
		Array.from({ length: first }, (_, index) => fetchPage(index + 1)),
	);
	// TMDB's trending pages repeat some titles of the pages before.
	const items: T[] = [];
	const seen = new Set<string>();
	const add = (page: Page<T>) => {
		for (const item of page.items)
			if (!seen.has(key(item))) {
				seen.add(key(item));
				items.push(item);
			}
	};
	pages.forEach(add);
	let total = Math.min(lastPage, ...pages.map((page) => page.totalPages));
	for (let next = first + 1; items.length < wanted && next <= total; next++) {
		const page = await fetchPage(next);
		add(page);
		total = Math.min(total, page.totalPages);
	}
	return items.slice(skip, wanted);
}

/**
 * A title's IMDb id, or null when it has none. Throws when TMDB fails twice:
 * leaving the title out would shift the titles after it.
 */
async function imdbId(
	type: MediaType,
	id: number,
	apiKey: string,
	retry = true,
): Promise<string | null> {
	const url = new URL(
		`https://api.themoviedb.org/3/${type}/${id}/external_ids`,
	);
	url.searchParams.set("api_key", apiKey);
	try {
		const response = await fetchTmdb(url, 8000, idLifetime);
		// A title TMDB no longer has has no IMDb id either.
		if (response.status === 404) return null;
		if (!response.ok) throw new Error(`TMDB answered ${response.status}`);
		const ids: { imdb_id?: string | null } = await response.json();
		return ids.imdb_id && /^tt\d+$/.test(ids.imdb_id) ? ids.imdb_id : null;
	} catch (error) {
		if (retry) return imdbId(type, id, apiKey, false);
		throw error;
	}
}

const tmdbRequest = (
	type: MediaType,
	language: Language,
	values: Partial<CatalogRequest>,
): CatalogRequest => ({
	type,
	id: null,
	season: null,
	page: "1",
	genre: "",
	year: "",
	sort: "trending",
	genres: false,
	query: "",
	language,
	...values,
});

/** The genres of movies or shows, by name, in `language`. */
export async function fetchGenres(
	type: AddonType,
	language: Language,
	apiKey: string,
) {
	try {
		const url = buildTmdbUrl(
			tmdbRequest(mediaType(type), language, { genres: true }),
			apiKey,
			"",
		);
		const data = await fetchTmdbJson<{
			genres?: { id: number; name: string }[];
		}>(url, 8000, genreLifetime);
		return data?.genres ?? [];
	} catch {
		return [];
	}
}

export interface MetaPreview {
	id: string;
	type: AddonType;
	name: string;
	poster?: string;
	posterShape: "poster";
	description?: string;
	releaseInfo?: string;
	genres?: string[];
}

export function metaPreview(
	title: CatalogTitle & { genre_ids?: number[] },
	id: string,
	type: AddonType,
	genres: { id: number; name: string }[],
): MetaPreview {
	const names = (title.genre_ids ?? []).flatMap((genreId) => {
		const genre = genres.find((item) => item.id === genreId);
		return genre ? [genre.name] : [];
	});
	return {
		id,
		type,
		name: titleName(title),
		poster: imageUrl(title.poster_path),
		posterShape: "poster",
		description: title.overview || undefined,
		releaseInfo: titleYear(title) || undefined,
		genres: names.length ? names : undefined,
	};
}

/**
 * The titles of a catalog from `path.skip` on, as Stremio lists them. Those
 * `hidden` says were watched are left out, but not from search.
 */
export async function fetchCatalog(
	type: AddonType,
	path: CatalogPath,
	language: Language,
	apiKey: string,
	cutoff: string,
	hidden?: (type: MediaType, id: number) => boolean,
): Promise<MetaPreview[]> {
	const hide = path.id === "search" ? undefined : hidden;
	const kind = mediaType(type);
	const genres = await fetchGenres(type, language, apiKey);
	let genre = "";
	if (path.genre) {
		const match = genres.find((item) => item.name === path.genre);
		if (!match) return [];
		genre = String(match.id);
	}
	const sort = path.id === "search" ? "trending" : path.id;
	return catalogWindow(
		path.skip,
		pageSize,
		async (page) => {
			const url = buildTmdbUrl(
				tmdbRequest(kind, language, {
					page: String(page),
					sort,
					genre,
					query: path.search ?? "",
				}),
				apiKey,
				cutoff,
			);
			const data = await fetchTmdbJson<CatalogResults>(url);
			// An empty page would end the list in Stremio: fail instead.
			if (!data?.results) throw new Error("TMDB did not answer.");
			await fillMissingFromEnglish(
				data as unknown as Record<string, unknown>,
				url,
				language,
			);
			const shown = releasedTitles(data, kind, cutoff).results.filter(
				(title) => !hide?.(kind, title.id),
			);
			const ids = await Promise.all(
				shown.map((title) => imdbId(kind, title.id, apiKey)),
			);
			return {
				items: shown.flatMap((title, index) => {
					const id = ids[index];
					return id ? [metaPreview(title, id, type, genres)] : [];
				}),
				totalPages: Math.min(data.total_pages, 500),
			};
		},
		(title) => title.id,
	);
}

interface ShowDetails extends TitleDetails {
	episode_run_time?: number[];
	last_air_date?: string | null;
	in_production?: boolean;
	backdrop_path: string | null;
}

export interface MetaVideo {
	id: string;
	title: string;
	season: number;
	episode: number;
	released: string;
	overview?: string;
	thumbnail?: string;
}

/** The released episodes of a show's seasons, as Stremio lists videos. */
export function showVideos(
	imdb: string,
	seasons: { season_number?: number; episodes?: Episode[] }[],
	cutoff: string,
	language: Language,
): MetaVideo[] {
	return seasons.flatMap((season) =>
		(season.episodes ?? [])
			.filter((episode) => isReleased(episode.air_date, cutoff))
			.map((episode) => ({
				id: `${imdb}:${season.season_number ?? 0}:${episode.episode_number}`,
				title:
					episode.name ||
					translate("Episode {number}", language, {
						number: episode.episode_number,
					}),
				season: season.season_number ?? 0,
				episode: episode.episode_number,
				released: `${episode.air_date}T00:00:00.000Z`,
				overview: episode.overview || undefined,
				thumbnail: imageUrl(episode.still_path, "w300"),
			})),
	);
}

/** "2008", or for shows "2008–2013" once ended, "2008–" while running. */
function releaseInfo(details: ShowDetails, type: AddonType) {
	const year = titleYear(details);
	if (type === "movie" || !year) return year || undefined;
	const end =
		!details.in_production && details.last_air_date
			? details.last_air_date.slice(0, 4)
			: "";
	return end === year ? year : `${year}–${end}`;
}

/** Seasons appended to one TMDB request at most. */
const seasonsPerRequest = 20;

/** The details of a title by IMDb id, or undefined when TMDB has none. */
export async function fetchMeta(
	type: AddonType,
	imdb: string,
	language: Language,
	apiKey: string,
	cutoff: string,
) {
	const kind = mediaType(type);
	const findUrl = new URL(`https://api.themoviedb.org/3/find/${imdb}`);
	findUrl.search = new URLSearchParams({
		api_key: apiKey,
		external_source: "imdb_id",
	}).toString();
	const found = await fetchTmdbJson<{
		movie_results?: { id: number }[];
		tv_results?: { id: number }[];
	}>(findUrl, 8000, idLifetime);
	const id = (kind === "tv" ? found?.tv_results : found?.movie_results)?.[0]
		?.id;
	if (!id) return undefined;

	const detailsUrl = buildTmdbUrl(
		tmdbRequest(kind, language, { id: String(id) }),
		apiKey,
		cutoff,
	);
	const details = await fetchTmdbJson<ShowDetails>(detailsUrl);
	if (!details) return undefined;
	await fillMissingFromEnglish(
		details as unknown as Record<string, unknown>,
		detailsUrl,
		language,
	);

	let videos: MetaVideo[] | undefined;
	if (type === "series") {
		const numbers = (details.seasons ?? [])
			.filter(
				(season) =>
					season.episode_count > 0 && isReleased(season.air_date, cutoff),
			)
			.map((season) => season.season_number);
		const chunks = Array.from(
			{ length: Math.ceil(numbers.length / seasonsPerRequest) },
			(_, index) =>
				numbers.slice(
					index * seasonsPerRequest,
					(index + 1) * seasonsPerRequest,
				),
		);
		const seasons = await Promise.all(
			chunks.map(async (chunk) => {
				const parts = chunk.map((number) => `season/${number}`);
				const url = new URL(`https://api.themoviedb.org/3/tv/${id}`);
				url.search = new URLSearchParams({
					api_key: apiKey,
					language,
					append_to_response: parts.join(","),
				}).toString();
				const data = await fetchTmdbJson<Record<string, unknown>>(url);
				if (!data) return [];
				await fillMissingFromEnglish(data, url, language, parts);
				return parts.flatMap((part) =>
					data[part]
						? [data[part] as { season_number?: number; episodes?: Episode[] }]
						: [],
				);
			}),
		);
		videos = showVideos(imdb, seasons.flat(), cutoff, language);
	}

	const runtime =
		type === "movie" ? details.runtime : details.episode_run_time?.[0];
	const released =
		type === "movie" ? details.release_date : details.first_air_date;
	return {
		id: imdb,
		type,
		name: titleName(details),
		poster: imageUrl(details.poster_path),
		posterShape: "poster" as const,
		background: imageUrl(details.backdrop_path, "w1280"),
		description: details.overview || undefined,
		releaseInfo: releaseInfo(details, type),
		released: released ? `${released}T00:00:00.000Z` : undefined,
		genres: details.genres?.map((genre) => genre.name),
		runtime: runtime
			? translate("{minutes} min", language, { minutes: runtime })
			: undefined,
		videos,
		behaviorHints: { defaultVideoId: type === "movie" ? imdb : null },
	};
}
