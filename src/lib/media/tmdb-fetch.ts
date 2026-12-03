// Server-side TMDB requests, shared by the app's catalog API and the add-on.

import { type CatalogResults, isReleased } from "./catalog";
import {
	applyEnglishFallback,
	needsEnglishFallback,
} from "./metadata-language";
import type { CatalogRequest } from "./tmdb";

/** Lists change during the day: kept 15 minutes. */
const listLifetime = 900;

export const fetchTmdb = (
	url: URL,
	timeout = 10000,
	revalidate = listLifetime,
) =>
	fetch(url, {
		next: { revalidate },
		signal: AbortSignal.timeout(timeout),
	});

/** The JSON of a TMDB request, or undefined when TMDB answers with an error. */
export async function fetchTmdbJson<T>(
	url: URL,
	timeout?: number,
	revalidate?: number,
): Promise<T | undefined> {
	const response = await fetchTmdb(url, timeout, revalidate);
	return response.ok ? response.json() : undefined;
}

/** Fills fields TMDB has no translation for from the English response. */
export async function fillMissingFromEnglish(
	data: Record<string, unknown>,
	url: URL,
	language: CatalogRequest["language"],
	/** Parts of the response to fill as well, such as appended seasons. */
	parts: string[] = [],
) {
	const pieces = (source: Record<string, unknown>) => [
		source,
		...parts.flatMap((part) => {
			const piece = source[part];
			return piece && typeof piece === "object"
				? [piece as Record<string, unknown>]
				: [];
		}),
	];
	if (
		language === "en" ||
		!pieces(data).some((piece) => needsEnglishFallback(piece, language))
	)
		return;
	try {
		const englishUrl = new URL(url);
		englishUrl.searchParams.set("language", "en");
		const english = await fetchTmdbJson<Record<string, unknown>>(englishUrl);
		if (!english) return;
		applyEnglishFallback(data, english, language);
		for (const part of parts) {
			const piece = data[part];
			const fallback = english[part];
			if (piece && typeof piece === "object" && fallback)
				applyEnglishFallback(
					piece as Record<string, unknown>,
					fallback as Record<string, unknown>,
					language,
				);
		}
	} catch {
		/* Keep localized metadata available when English enrichment fails. */
	}
	await fillTitlesFromEnglish(data, url, language);
}

/** English titles change seldom: kept a day. */
const titleLifetime = 24 * 60 * 60;

/**
 * Fills the titles of a list that the English list did not hold, one by one:
 * TMDB orders some lists, trending ones above all, differently in English.
 */
async function fillTitlesFromEnglish(
	data: Record<string, unknown>,
	url: URL,
	language: CatalogRequest["language"],
) {
	const results = data.results;
	if (!Array.isArray(results)) return;
	// The type of a list's titles, unless each says its own ("trending/all").
	const listType = url.pathname
		.split("/")
		.find((part) => part === "movie" || part === "tv");
	await Promise.all(
		results.map(async (item: Record<string, unknown>) => {
			const type = item?.media_type ?? listType;
			if (
				(type !== "movie" && type !== "tv") ||
				typeof item.id !== "number" ||
				!needsEnglishFallback(item, language)
			)
				return;
			try {
				const englishUrl = new URL(
					`https://api.themoviedb.org/3/${type}/${item.id}`,
				);
				englishUrl.search = new URLSearchParams({
					api_key: url.searchParams.get("api_key") ?? "",
					language: "en",
				}).toString();
				const english = await fetchTmdbJson<Record<string, unknown>>(
					englishUrl,
					8000,
					titleLifetime,
				);
				if (english) applyEnglishFallback(item, english, language);
			} catch {
				/* The title keeps its own name. */
			}
		}),
	);
}

/** A list page limited to released movies and series. */
export function releasedTitles(
	catalog: CatalogResults,
	type: CatalogRequest["type"],
	cutoff: string,
): CatalogResults {
	return {
		page: catalog.page,
		total_pages: Math.min(catalog.total_pages, 500),
		results: catalog.results
			.filter(
				(item) => type !== "all" || ["movie", "tv"].includes(item.media_type),
			)
			.map((item) => ({ ...item, media_type: item.media_type || type }))
			.filter((item) =>
				isReleased(
					item.media_type === "tv" ? item.first_air_date : item.release_date,
					cutoff,
				),
			) as CatalogResults["results"],
	};
}
