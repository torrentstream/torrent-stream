import { type NextRequest, NextResponse } from "next/server";
import { getRuntimeConfig } from "@/lib/config/runtime";
import { addonCatalogs, addonTypes, fetchGenres } from "@/lib/media/addon";
import { DEFAULT_TMDB_API_KEY } from "@/lib/media/tmdb";
import { getProfile } from "@/lib/profiles/storage";

/**
 * The Stremio add-on of a profile: its link carries the profile, so the
 * catalogs and details are in that profile's language and the streams it
 * finds follow its settings.
 */
export async function GET(
	_request: NextRequest,
	context: RouteContext<"/api/addon/[profile]/manifest.json">,
) {
	const { profile } = await context.params;
	if (!getProfile(profile))
		return NextResponse.json({ error: "Unknown profile." }, { status: 404 });
	const { config } = getRuntimeConfig(profile);
	const apiKey = config.tmdbApiKey || DEFAULT_TMDB_API_KEY;
	// Without genres the catalogs still work, only without the filter.
	const [movie, series] = await Promise.all(
		addonTypes.map((type) => fetchGenres(type, config.language, apiKey)),
	);
	return NextResponse.json({
		id: `community.torrent-stream.${profile}`,
		version: "3.0.0",
		name: "Torrent Stream",
		description:
			"This addon enables Stremio to stream movies and shows from torrents",
		//"icon": "URL to 256x256 monochrome png icon",
		//"background": "URL to 1024x786 png/jpg background",
		types: addonTypes,
		resources: ["catalog", "meta", "stream"],
		catalogs: addonCatalogs(config.language, {
			movie: movie.map((genre) => genre.name),
			series: series.map((genre) => genre.name),
		}),
		idPrefixes: ["tt"],
	});
}
