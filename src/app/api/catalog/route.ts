import { type NextRequest, NextResponse } from "next/server";
import {
	type Episode,
	isReleased,
	releaseCutoffDate,
	type TitleDetails,
} from "@/lib/media/catalog";
import {
	resolveSeriesStreamReference,
	type StreamReference,
} from "@/lib/media/stream-reference";
import {
	buildTmdbUrl,
	DEFAULT_TMDB_API_KEY,
	parseCatalogRequest,
} from "@/lib/media/tmdb";
import {
	fetchTmdb,
	fillMissingFromEnglish,
	releasedTitles,
} from "@/lib/media/tmdb-fetch";
import { requestConfig } from "@/lib/profiles/request";

const errorResponse = (error: string, status: number) =>
	NextResponse.json({ error }, { status });

export async function GET(request: NextRequest) {
	const catalogRequest = parseCatalogRequest(request.nextUrl.searchParams);
	if (!catalogRequest) return errorResponse("Invalid catalog request.", 400);
	const { type, id, season, genres, language } = catalogRequest;

	const key = (await requestConfig()).tmdbApiKey || DEFAULT_TMDB_API_KEY;
	const cutoff = releaseCutoffDate();
	const url = buildTmdbUrl(catalogRequest, key, cutoff);

	try {
		const response = await fetchTmdb(url);
		if (!response.ok) {
			return response.status === 404
				? errorResponse("This movie or show could not be found.", 404)
				: errorResponse(
						"The movie catalog is temporarily unavailable. Try again.",
						502,
					);
		}
		const data = await response.json();
		if (language !== "en") await fillMissingFromEnglish(data, url, language);

		if (genres) return NextResponse.json(data);
		if (!id) return NextResponse.json(releasedTitles(data, type, cutoff));
		if (season !== null) {
			await addStreamReference(data, url, id, season);
			data.episodes = (data.episodes || []).filter((episode: Episode) =>
				isReleased(episode.air_date, cutoff),
			);
			return NextResponse.json({ ...data, media_type: type });
		}
		if (
			!isReleased(
				type === "tv" ? data.first_air_date : data.release_date,
				cutoff,
			)
		) {
			return errorResponse(
				"This movie or show is not available yet. New releases appear one day after their release date.",
				404,
			);
		}
		if (type === "tv")
			data.seasons = (data.seasons || []).filter(
				(item: NonNullable<TitleDetails["seasons"]>[number]) =>
					item.episode_count > 0 && isReleased(item.air_date, cutoff),
			);
		return NextResponse.json({ ...data, media_type: type });
	} catch {
		return errorResponse("Could not reach the movie catalog. Try again.", 502);
	}
}

/** Series without an IMDb id need another reference to look up streams. */
async function addStreamReference(
	data: { episodes?: Episode[]; stream_reference?: StreamReference },
	seasonUrl: URL,
	id: string,
	season: string,
) {
	try {
		const parentUrl = new URL(seasonUrl);
		parentUrl.pathname = `/3/tv/${id}`;
		parentUrl.searchParams.set("append_to_response", "external_ids");
		const response = await fetchTmdb(parentUrl, 8000);
		if (!response.ok) return;
		const parent = await response.json();
		if (parent.imdb_id || parent.external_ids?.imdb_id) return;
		data.stream_reference = await resolveSeriesStreamReference(
			parent.original_name || parent.name,
			Number(season),
			data.episodes || [],
		);
	} catch {
		/* Optional enrichment must not prevent episode browsing. */
	}
}
