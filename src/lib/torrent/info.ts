import MemoryChunkStore from "memory-chunk-store";
import type { Torrent, TorrentFile } from "webtorrent";
import { getRuntimeConfig } from "@/lib/config/runtime";
import { createLimit } from "@/lib/limit";
import { LRU } from "@/lib/lru";
import { isEpisodeFile } from "@/lib/media/episode";
import {
	getReadableProgress,
	getReadableSize,
	getReadableSpeed,
	isSubtitleFile,
	isVideoFile,
} from "@/lib/media/file";
import { getFormats, type TorrentFormat } from "@/lib/media/format";
import { getInfoClient } from "./clients";
import { fileDownloaded } from "./file-progress";
import { getHistoricalSpeeds, getStreamedFiles, getStreams } from "./streams";
import { getTransfer } from "./transfer";

const torrentInfoCache = new LRU<string, Promise<TorrentInfo | undefined>>(500);
// Lookups spend nearly all their time waiting for peers, so many can run at once.
const limitFetchTorrentInfo = createLimit(30);

export function getTorrentInfo(uri: string) {
	const cached = torrentInfoCache.get(uri);
	if (cached) return cached;

	const promise = limitFetchTorrentInfo(() => fetchTorrentInfo(uri)).then(
		(info) => {
			if (!info) torrentInfoCache.delete(uri);
			return info;
		},
	);

	torrentInfoCache.put(uri, promise);
	return promise;
}

function fetchTorrentInfo(uri: string) {
	return new Promise<TorrentInfo | undefined>((resolve) => {
		let completed = false;

		const onTorrent = (torrent: Torrent) => {
			if (completed) return;
			if (torrent.destroyed) {
				completed = true;
				clearTimeout(timeout);
				resolve(undefined);
				return;
			}
			if (!torrent.ready) {
				torrent.once("ready", () => onTorrent(torrent));
				return;
			}
			completed = true;
			clearTimeout(timeout);
			const info = new TorrentInfo(torrent);
			torrent.destroy();
			resolve(info);
		};

		const torrent = getInfoClient().add(
			uri,
			{
				store: MemoryChunkStore,
				destroyStoreOnDestroy: true,
			},
			onTorrent,
		);

		const timeout = setTimeout(() => {
			if (completed) return;
			completed = true;
			torrent.destroy();
			resolve(undefined);
		}, getRuntimeConfig().config.torrent.addTimeout);
	});
}

/** Bytes of a file that are downloaded; see `fileDownloaded`. */
export function getFileDownloaded(torrent: Torrent, file: TorrentFile) {
	const { bitfield, pieces } = torrent;
	if (torrent.destroyed || !bitfield) return 0;
	return fileDownloaded(file, {
		pieceLength: torrent.pieceLength,
		lastPieceLength: torrent.lastPieceLength,
		pieceCount: pieces.length,
		held: (index) => {
			const piece = pieces[index];
			if (bitfield.get(index) || !piece) return Number.POSITIVE_INFINITY;
			return piece.length - piece.missing;
		},
	});
}

export class TorrentInfo {
	name: string;
	infoHash: string;
	size: number;
	readableSize: string;
	progress: number;
	readableProgress: string;
	downloaded: number;
	readableDownloaded: string;
	uploaded: number;
	readableUploaded: string;
	downloadSpeed: number;
	readableDownloadSpeed: string;
	uploadSpeed: number;
	readableUploadSpeed: string;
	historicalSpeeds: { date: Date; download: number; upload: number }[];
	peers: number;
	streams: number;
	files: TorrentFileInfo[];

	constructor(torrent: Torrent) {
		this.name = torrent.name;
		this.infoHash = torrent.infoHash;
		this.size = torrent.length;
		this.readableSize = getReadableSize(this.size);
		this.progress = torrent.progress;
		this.readableProgress = getReadableProgress(this.progress);
		// Counted as its tracker counts them (see `transfer.ts`); what the
		// store holds is its progress.
		const transfer = getTransfer(torrent);
		this.downloaded = transfer.downloaded;
		this.readableDownloaded = getReadableSize(this.downloaded);
		this.uploaded = transfer.uploaded;
		this.readableUploaded = getReadableSize(this.uploaded);
		this.downloadSpeed = transfer.downloadSpeed;
		this.readableDownloadSpeed = getReadableSpeed(this.downloadSpeed);
		this.uploadSpeed = transfer.uploadSpeed;
		this.readableUploadSpeed = getReadableSpeed(this.uploadSpeed);
		this.historicalSpeeds = getHistoricalSpeeds(torrent);
		this.peers = torrent.numPeers;
		this.streams = getStreams(torrent).length;
		this.files = torrent.files.map(
			(file) => new TorrentFileInfo(torrent, file),
		);
	}
}

export class TorrentFileInfo {
	name: string;
	index: number;
	path: string;
	size: number;
	readableSize: string;
	progress: number;
	readableProgress: string;
	downloaded: number;
	readableDownloaded: string;
	formats: { formats: TorrentFormat[]; quality: string; score: number };
	streams: number;
	streamed: boolean;
	isVideo: boolean;
	isSubtitle: boolean;

	constructor(torrent: Torrent, file: TorrentFile) {
		this.name = file.name;
		this.index = torrent.files.indexOf(file);
		this.path = file.path;
		this.size = file.length;
		this.readableSize = getReadableSize(this.size);
		this.downloaded = getFileDownloaded(torrent, file);
		this.progress = this.size ? this.downloaded / this.size : 0;
		this.readableProgress = getReadableProgress(this.progress);
		this.readableDownloaded = getReadableSize(this.downloaded);
		this.formats = getFormats(this.name);
		this.streams = getStreams(torrent).filter((stream) =>
			stream.files.has(this.path),
		).length;
		this.streamed =
			this.streams > 0 || getStreamedFiles(torrent).has(this.path);
		this.isVideo = isVideoFile(this.name);
		this.isSubtitle = isSubtitleFile(this.name);
	}

	/** `torrentName` supplies the season when neither file nor folders name it. */
	isCorrectEpisode(season: number, episode: number, torrentName?: string) {
		if (season === 0) return true;
		return isEpisodeFile(this.path, season, episode, torrentName);
	}
}
