import { type NextRequest, NextResponse } from "next/server";
import { withProfile } from "@/lib/config/runtime";
import { tryParseEnum } from "@/lib/enum";
import { isImdbId } from "@/lib/media/imdb";
import { searchOpenSubtitles } from "@/lib/media/opensubtitles";
import { getProfile } from "@/lib/profiles/storage";
import { TorrentCategory } from "@/lib/search/provider";
import { getStremioStreams } from "@/lib/search/stremio";

/**
 * The streams of a movie or episode (`id`: "tt123.json" or "tt123:1:2.json"),
 * found with the settings of the profile in the link: Stremio's add-on, and
 * the app's own search.
 */
export async function GET(
	request: NextRequest,
	context: RouteContext<"/api/addon/[profile]/stream/[category]/[id]">,
) {
	const { profile, category, id } = await context.params;
	if (!getProfile(profile))
		return NextResponse.json({ error: "Unknown profile." }, { status: 404 });
	return withProfile(profile, () => streams(request, category, id));
}

async function streams(
	request: NextRequest,
	categoryString: string,
	id: string,
) {
	const category = tryParseEnum(TorrentCategory, categoryString);

	if (!category) {
		return NextResponse.json({ error: "Invalid category." }, { status: 400 });
	}

	const [imdbId, seasonStr, episodeStr] = id.replace(/\.json$/, "").split(":");

	if (!isImdbId(imdbId)) {
		return NextResponse.json(
			{ error: "Invalid IMDb ID format." },
			{ status: 400 },
		);
	}

	const season = seasonStr ? Number(seasonStr) : undefined;
	if (season !== undefined && (Number.isNaN(season) || season < 0)) {
		return NextResponse.json(
			{ error: "Invalid season number." },
			{ status: 400 },
		);
	}

	const episode = episodeStr ? Number(episodeStr) : undefined;
	if (episode !== undefined && (Number.isNaN(episode) || episode < 1)) {
		return NextResponse.json(
			{ error: "Invalid episode number." },
			{ status: 400 },
		);
	}

	if (
		category === TorrentCategory.Series &&
		(season === undefined || episode === undefined)
	) {
		return NextResponse.json(
			{ error: "Series streams need a season and an episode." },
			{ status: 400 },
		);
	}

	const protocol =
		request.headers.get("x-forwarded-proto") ||
		request.nextUrl.protocol.replace(":", "");
	const host = request.headers.get("host");

	const endpoint = `${protocol}://${host}/api/file`;

	const [{ streams, autoplay }, subtitles] = await Promise.all([
		getStremioStreams(endpoint, category, imdbId, season, episode),
		searchOpenSubtitles(imdbId, season, episode),
	]);

	return NextResponse.json({
		streams: streams.map((stream) => ({
			...stream,
			subtitles: [
				...(stream.subtitles || []),
				...subtitles.subtitles.map((subtitle) => ({
					...subtitle,
					url: new URL(subtitle.url, `${protocol}://${host}`).href,
				})),
			],
		})),
		autoplay,
		subtitleError: subtitles.error,
	});
}
