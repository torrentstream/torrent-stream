import { randomBytes } from "node:crypto";
import { getRuntimeConfig } from "@/lib/config/runtime";
import { isProviderEnabled } from "@/lib/config/schema";
import { encryptText } from "@/lib/encryption";
import { logger } from "@/lib/logging/logger";
import { getReadableSize } from "@/lib/media/file";
import { getFormats, TorrentFormat } from "@/lib/media/format";
import {
	getTorrentInfo,
	type TorrentFileInfo,
	type TorrentInfo,
} from "@/lib/torrent/info";
import { serializeTorrentRequest } from "@/lib/torrent/request";
import { trackerAccount } from "./accounts";
import { pickAutoplay } from "./autoplay";
import { TorrentCategory } from "./provider";
import { providers } from "./provider-registry";
import type { TorrentSearchResult } from "./result";

/**
 * The subtitle files of a torrent that go with a movie or episode: a pack's
 * are the episode's own, not every episode's. `url` gives a file's address.
 */
export function torrentSubtitles(
	files: TorrentFileInfo[],
	torrentName: string,
	url: (index: number) => string,
	season?: number,
	episode?: number,
): NonNullable<StremioStream["subtitles"]> {
	const single = files.filter((file) => file.isVideo).length === 1;
	return files
		.filter(
			(file) =>
				file.isSubtitle &&
				(single ||
					season === undefined ||
					episode === undefined ||
					file.isCorrectEpisode(season, episode, torrentName)),
		)
		.map((file) => ({
			id: file.index.toString(),
			url: url(file.index),
			lang: file.name,
			format: getSubtitleFormat(file.name),
		}));
}

export type StremioStream = {
	name: string;
	title?: string;
	description?: string;
	url?: string;
	infoHash?: string;
	fileIdx?: number;
	sources?: string[];
	subtitles?: {
		id: string;
		url: string;
		lang: string;
		label?: string;
		hearingImpaired?: boolean;
		format?: "srt" | "vtt";
	}[];
	behaviorHints?: {
		bingeGroup?: string;
		filename?: string;
		videoSize?: number;
	};
};

export async function getStremioStreams(
	endpoint: string,
	category: TorrentCategory,
	imdbId: string,
	season?: number,
	episode?: number,
) {
	let torrents = await searchTorrents(imdbId, category, season, episode);

	torrents = torrents.filter((torrent) => {
		// Indexers that do not report seeders at all are kept.
		if (torrent.seeds === 0) return false;
		if (!isAllowedLanguage(torrent.language.code)) return false;
		if (!isAllowedFormat(torrent.formats.formats)) return false;
		if (
			season !== undefined &&
			episode !== undefined &&
			!torrent.isCorrectEpisode(Number(season), Number(episode))
		)
			return false;

		return true;
	});

	let streams = (
		await Promise.all(
			torrents.map((torrent) =>
				getStreamsFromTorrent(endpoint, torrent, season, episode),
			),
		)
	).flat();

	streams = streams.filter((stream) => isAllowedFormat(stream.formats));

	logger.info(
		`Search found ${streams.length} streams for ${category === TorrentCategory.Movie ? imdbId : `${imdbId} season ${season} episode ${episode}`}`,
	);

	const {
		languages,
		providerOrder,
		sortPriority,
		autoplayMaxQuality,
		autoplayHdr,
		autoplayRemux,
	} = getRuntimeConfig().config.search;
	const languagePriority = new Map(
		languages.map((language, index) => [language, index]),
	);
	const providerPriority = new Map<string, number>(
		providerOrder.map((provider, index) => [provider, index]),
	);

	streams.sort((a, b) => {
		for (const criterion of sortPriority) {
			let difference = 0;
			if (criterion === "quality" && a.score !== b.score) {
				difference = b.score - a.score;
			} else if (criterion === "provider") {
				difference =
					(providerPriority.get(a.provider) ?? providerOrder.length) -
					(providerPriority.get(b.provider) ?? providerOrder.length);
			} else if (criterion === "language") {
				difference =
					(languagePriority.get(a.language) ?? languages.length) -
					(languagePriority.get(b.language) ?? languages.length);
			} else if (criterion === "seeds") {
				difference = b.seeds - a.seeds;
			}
			if (difference !== 0 && !Number.isNaN(difference)) return difference;
		}
		return 0;
	});

	return {
		streams: streams.map(({ stream }) => stream),
		autoplay: pickAutoplay(streams, {
			languages,
			maxQuality: autoplayMaxQuality,
			allowHdr: autoplayHdr,
			allowRemux: autoplayRemux,
		}),
	};
}

async function searchTorrents(
	query: string,
	category: TorrentCategory,
	season?: number,
	episode?: number,
) {
	const config = getRuntimeConfig().config;
	const promises = providers.map((provider) =>
		isProviderEnabled(config, provider.id)
			? provider.searchTorrentsByCategory(query, category, season, episode)
			: Promise.resolve([]),
	);

	let results = (await Promise.all(promises)).flat();

	results = new Map(
		results.map((torrent) => [`${torrent.tracker}:${torrent.name}`, torrent]),
	)
		.values()
		.toArray();

	return results;
}

async function getStreamsFromTorrent(
	endpoint: string,
	torrent: TorrentSearchResult,
	season?: number,
	episode?: number,
) {
	const uri = torrent.torrent || torrent.magnet;
	if (!uri) return [];

	let info: TorrentInfo | undefined;

	if (torrent.magnet && torrent.fileName && torrent.fileIndex !== undefined) {
		info = {
			files: [
				{
					name: torrent.fileName,
					index: torrent.fileIndex,
					size: torrent.size || 0,
					readableSize: getReadableSize(torrent.size || 0),
					formats: getFormats(torrent.name),
					isVideo: true,
					isSubtitle: false,
					isCorrectEpisode: (_s, _e) => true,
				},
			],
		} as TorrentInfo;
	} else {
		info = await getTorrentInfo(uri);
	}

	if (!info) return [];

	const uriSegment = encodeURIComponent(
		encryptText(
			serializeTorrentRequest({
				uri,
				provider: torrent.provider,
				account: trackerAccount(getRuntimeConfig().config, torrent.provider)
					?.username,
				tracker: torrent.tracker,
			}),
		),
	);

	const {
		formats: torrentFormats,
		quality: torrentQuality,
		score: torrentScore,
	} = torrent.formats;

	const { flag, language } = torrent.language;

	let videos = info.files.filter((file) => file.isVideo);
	if (season !== undefined && episode !== undefined) {
		videos = videos.filter((file) =>
			file.isCorrectEpisode(Number(season), Number(episode), torrent.name),
		);
	}

	const videosSize = videos.reduce((acc, file) => acc + file.size, 0);

	videos = videos.filter(
		(file) => file.size > videosSize / (videos.length + 1),
	);

	return videos.map((file) => {
		const {
			formats: fileFormats,
			quality: fileQuality,
			score: fileScore,
		} = file.formats;

		const score = Math.max(torrentScore, fileScore);
		const quality = fileScore > torrentScore ? fileQuality : torrentQuality;
		// A pack named without a quality is as good as its files say.
		const known = [...new Set([...torrentFormats, ...fileFormats])].filter(
			(format) => format !== TorrentFormat.Unknown,
		);
		const formats = known.length ? known : [TorrentFormat.Unknown];

		const streamId = randomBytes(8).toString("hex");

		const stream: StremioStream = {
			name: quality,
			description: [
				torrent.name,
				videos.length > 1 && file.name,
				[
					torrent.size && `💾 ${file.readableSize}`,
					torrent.seeds && `⬆️ ${torrent.seeds}`,
					torrent.peers && `⬇️ ${torrent.peers}`,
				]
					.filter(Boolean)
					.join(" "),
				`${flag} ${language} ⚙️ ${torrent.tracker}`,
			]
				.filter(Boolean)
				.join("\n"),
			url: [endpoint, `${uriSegment}?s=${streamId}&f=${file.index}`].join("/"),
			subtitles: torrentSubtitles(
				info.files,
				torrent.name,
				(index) =>
					[endpoint, `${uriSegment}?s=${streamId}&f=${index}`].join("/"),
				season === undefined ? undefined : Number(season),
				episode === undefined ? undefined : Number(episode),
			),
			behaviorHints: {
				bingeGroup: torrent.name,
				filename: file.name,
				videoSize: file.size,
			},
		};

		return {
			stream,
			torrentName: torrent.name,
			fileName: file.name,
			formats,
			quality,
			score,
			provider: torrent.provider,
			language: torrent.language.code,
			seeds: torrent.seeds ?? 0,
		};
	});
}

/** Stremio only names these two; other types are told apart by file name. */
export function getSubtitleFormat(fileName: string) {
	const name = fileName.toLowerCase();
	if (name.endsWith(".srt")) return "srt";
	if (name.endsWith(".vtt")) return "vtt";
	return undefined;
}

function isAllowedLanguage(language: string) {
	const { languages } = getRuntimeConfig().config.search;
	return languages.includes(language);
}

function isAllowedFormat(formats: TorrentFormat[]) {
	const { formats: allowedFormats } = getRuntimeConfig().config.search;
	for (const format of formats) {
		if (!allowedFormats.includes(format)) {
			return false;
		}
	}
	return true;
}
