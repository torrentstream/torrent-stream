import { type NextRequest, NextResponse } from "next/server";
import { getRuntimeConfig } from "@/lib/config/runtime";
import { fetchMeta, isAddonType } from "@/lib/media/addon";
import { releaseCutoffDate } from "@/lib/media/catalog";
import { isImdbId } from "@/lib/media/imdb";
import { DEFAULT_TMDB_API_KEY } from "@/lib/media/tmdb";
import { getProfile } from "@/lib/profiles/storage";

/**
 * The details of a movie or show by IMDb id ("tt123.json"), with a show's
 * episodes, from TMDB in the language of the profile in the link.
 */
export async function GET(
	_request: NextRequest,
	context: RouteContext<"/api/addon/[profile]/meta/[type]/[id]">,
) {
	const { profile, type, id } = await context.params;
	if (!getProfile(profile))
		return NextResponse.json({ error: "Unknown profile." }, { status: 404 });
	if (!isAddonType(type))
		return NextResponse.json({ error: "Invalid type." }, { status: 400 });
	const imdb = id.replace(/\.json$/, "");
	if (!isImdbId(imdb))
		return NextResponse.json(
			{ error: "Invalid IMDb ID format." },
			{ status: 400 },
		);
	const { config } = getRuntimeConfig(profile);
	try {
		const meta = await fetchMeta(
			type,
			imdb,
			config.language,
			config.tmdbApiKey || DEFAULT_TMDB_API_KEY,
			releaseCutoffDate(),
		);
		return meta
			? NextResponse.json({ meta })
			: NextResponse.json(
					{ error: "This movie or show could not be found." },
					{ status: 404 },
				);
	} catch {
		return NextResponse.json(
			{ error: "Could not reach the movie catalog. Try again." },
			{ status: 502 },
		);
	}
}
