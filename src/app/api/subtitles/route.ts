import { type NextRequest, NextResponse } from "next/server";
import { decryptText } from "@/lib/encryption";
import { isImdbId } from "@/lib/media/imdb";
import { searchOpenSubtitles } from "@/lib/media/opensubtitles";
import { withRequestProfile } from "@/lib/profiles/request";
import { type StremioStream, torrentSubtitles } from "@/lib/search/stremio";
import { TorrentInfo } from "@/lib/torrent/info";
import { getOrAddTorrent, metadataDeadline } from "@/lib/torrent/playback";
import { parseTorrentRequest } from "@/lib/torrent/request";

type Subtitles = NonNullable<StremioStream["subtitles"]>;

/**
 * The subtitles of a stream played again from the watch history, as a search
 * gives them: the files of its torrent that belong to it, and OpenSubtitles'
 * for the movie or episode.
 *
 * `file` is the stream's address on this server ("/api/file/…?s=…&f=…"), `id`
 * the movie or episode ("tt123" or "tt123:1:2").
 */
export async function GET(request: NextRequest) {
	const file = request.nextUrl.searchParams.get("file") ?? "";
	const [imdbId, seasonText, episodeText] = (
		request.nextUrl.searchParams.get("id") ?? ""
	).split(":");
	const season = seasonText ? Number(seasonText) : undefined;
	const episode = episodeText ? Number(episodeText) : undefined;
	if (!isImdbId(imdbId) || !file.startsWith("/api/file/"))
		return NextResponse.json({ error: "Invalid stream." }, { status: 400 });

	const [ownFiles, openSubtitles] = await Promise.all([
		ownSubtitles(file, season, episode).catch((): Subtitles => []),
		// With the languages and account of the browser's profile.
		withRequestProfile(() => searchOpenSubtitles(imdbId, season, episode)),
	]);
	return NextResponse.json({
		subtitles: [...ownFiles, ...openSubtitles.subtitles],
	});
}

/** The subtitle files of the stream's torrent that go with its video. */
async function ownSubtitles(
	file: string,
	season: number | undefined,
	episode: number | undefined,
): Promise<Subtitles> {
	const url = new URL(file, "http://localhost");
	const segment = url.pathname.slice("/api/file/".length);
	const streamId = url.searchParams.get("s");
	if (!segment || !streamId) return [];
	// As long as the player waits for the same torrent: it cannot start sooner.
	const torrent = await getOrAddTorrent(
		parseTorrentRequest(decryptText(decodeURIComponent(segment))),
		metadataDeadline,
	);
	if (typeof torrent === "string") return [];
	return torrentSubtitles(
		new TorrentInfo(torrent).files,
		torrent.name,
		(index) => `/api/file/${segment}?s=${streamId}&f=${index}`,
		season,
		episode,
	);
}
