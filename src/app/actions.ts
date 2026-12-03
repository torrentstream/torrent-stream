"use server";

import { deploymentConfig } from "@/lib/config/deployment";
import {
	currentProfileId,
	getRuntimeConfig,
	saveRuntimeConfig,
	withProfile,
} from "@/lib/config/runtime";
import { parseRuntimeConfig, type RuntimeConfig } from "@/lib/config/schema";
import { decryptText } from "@/lib/encryption";
import { getReadableSize } from "@/lib/media/file";
import { withRequestProfile } from "@/lib/profiles/request";
import { getProfile } from "@/lib/profiles/storage";
import { isProfileId } from "@/lib/profiles/watch";
import { getProviderName, providers } from "@/lib/search/provider-registry";
import {
	clearProviderStatuses,
	getProviderStatuses,
} from "@/lib/search/provider-status";
import { getTorrentClient } from "@/lib/torrent/clients";
import { applyRuntimeTorrentConfig } from "@/lib/torrent/configuration";
import { getFileDownloaded, TorrentInfo } from "@/lib/torrent/info";
import { parseTorrentRequest } from "@/lib/torrent/request";
import {
	destroyTorrent,
	getSeedStats,
	getStreams,
	getTorrentByUri,
	getTorrentProvider,
	getTorrentTracker,
} from "@/lib/torrent/streams";
import { getTransfer } from "@/lib/torrent/transfer";

export interface TorrentStats {
	torrents: {
		name: string;
		provider: string;
		infoHash: string;
		streams: number;
		peers: number;
		size: string;
		progress: string;
		downloaded: string;
		uploaded: string;
		downloadSpeed: string;
		uploadSpeed: string;
		seeding: boolean;
		historicalSpeeds: {
			date: Date;
			download: number;
			upload: number;
		}[];
		files: {
			name: string;
			path: string;
			size: string;
			progress: string;
			downloaded: string;
			isVideo: boolean;
			isSubtitle: boolean;
			streams: number;
			streamed: boolean;
		}[];
	}[];
	showProgress: boolean;
	showDeleteFiles: boolean;
}

export async function getTorrents(): Promise<TorrentStats> {
	const torrentClient = getTorrentClient();
	return {
		torrents: torrentClient.torrents
			.filter((torrent) => torrent.ready)
			.toReversed()
			.map((torrent) => {
				const info = new TorrentInfo(torrent);
				const seed = getSeedStats(torrent);
				return {
					name: info.name,
					// The tracker it was found on; the provider when it names none.
					provider:
						getTorrentTracker(torrent) ||
						getProviderName(getTorrentProvider(torrent)),
					infoHash: info.infoHash,
					streams: info.streams,
					peers: info.peers,
					size: info.readableSize,
					progress: info.readableProgress,
					downloaded: info.readableDownloaded,
					uploaded: info.readableUploaded,
					downloadSpeed: info.readableDownloadSpeed,
					uploadSpeed: info.readableUploadSpeed,
					seeding: seed?.seeding ?? false,
					historicalSpeeds: info.historicalSpeeds,
					files: info.files
						.filter((file) => file.streamed)
						.map((file) => ({
							name: file.name,
							path: file.path,
							size: file.readableSize,
							progress: file.readableProgress,
							downloaded: file.readableDownloaded,
							isVideo: file.isVideo,
							isSubtitle: file.isSubtitle,
							streams: file.streams,
							streamed: file.streamed,
						}))
						.sort((a, b) => a.path.localeCompare(b.path)),
				};
			}),
		showProgress: getRuntimeConfig().config.storage.mode === "file",
		showDeleteFiles:
			getRuntimeConfig().config.storage.mode === "file" &&
			getRuntimeConfig().config.storage.keepFiles,
	};
}

/** The number of torrents the client has, for the menu. */
export async function getTorrentCount() {
	return getTorrentClient().torrents.filter((torrent) => torrent.ready).length;
}

export async function getPlaybackStats(uri: string, fileIndex: number) {
	if (!Number.isInteger(fileIndex) || fileIndex < 0) return null;
	const request = parseTorrentRequest(decryptText(uri));
	const torrent =
		getTorrentByUri(request.uri) ?? (await getTorrentClient().get(request.uri));
	if (!torrent || torrent.destroyed) return null;
	const file = torrent.files[fileIndex];
	const transfer = getTransfer(torrent);
	return {
		ready: torrent.ready,
		peers: torrent.numPeers,
		download: getReadableSize(transfer.downloadSpeed),
		upload: getReadableSize(transfer.uploadSpeed),
		downloaded:
			getRuntimeConfig().config.storage.mode === "file"
				? getReadableSize(file ? getFileDownloaded(torrent, file) : 0)
				: null,
	};
}

export async function removeTorrent(
	infoHash: string,
	deleteFiles?: boolean,
): Promise<void> {
	const torrent = await getTorrentClient().get(infoHash);
	if (!torrent) return;
	await destroyTorrent(torrent, deleteFiles);
}

/** The server's settings, with those of the browser's profile. */
export async function getConfiguration() {
	return withRequestProfile(async () => ({
		...getRuntimeConfig(),
		/** The profile these settings are for. */
		profileId: currentProfileId(),
		providerOptions: providers.map((provider) => ({
			id: provider.id,
			name: provider.name,
			trackers: provider.trackers,
		})),
	}));
}

/**
 * The settings of the profile a page is for: given by the page, as another
 * tab may have switched this browser's profile since.
 */
function withPageProfile<T>(profileId: unknown, run: () => T) {
	if (!isProfileId(profileId) || !getProfile(profileId))
		throw new Error("Unknown profile.");
	return withProfile(profileId, run);
}

export async function getProviderStatus(profileId: unknown) {
	return withPageProfile(profileId, () => getProviderStatuses());
}

export type SaveConfigurationResult =
	| {
			requiresConfirmation: true;
			activeStreams: number;
			activeTorrents: number;
	  }
	| {
			requiresConfirmation: false;
			config: RuntimeConfig;
			revision: string;
			torrentsReloaded: boolean;
			interruptedStreams: number;
	  };

export async function saveConfiguration(
	profileId: unknown,
	value: unknown,
	expectedRevision: string,
	confirmRestart = false,
): Promise<SaveConfigurationResult> {
	return withPageProfile(profileId, () =>
		save(value, expectedRevision, confirmRestart),
	);
}

async function save(
	value: unknown,
	expectedRevision: string,
	confirmRestart: boolean,
): Promise<SaveConfigurationResult> {
	const next = parseRuntimeConfig(value, deploymentConfig.dataPath);
	const previous = getRuntimeConfig();
	const storageRestartRequired =
		previous.config.storage.mode !== next.storage.mode ||
		previous.config.storage.path !== next.storage.path;

	if (storageRestartRequired && !confirmRestart) {
		const torrentClient = getTorrentClient();
		return {
			requiresConfirmation: true,
			activeStreams: torrentClient.torrents.reduce(
				(total, torrent) => total + getStreams(torrent).length,
				0,
			),
			activeTorrents: torrentClient.torrents.length,
		};
	}

	const saved = saveRuntimeConfig(next, expectedRevision);
	clearProviderStatuses();
	const applied = await applyRuntimeTorrentConfig(previous.config);
	return {
		requiresConfirmation: false,
		config: saved.config,
		revision: saved.revision,
		...applied,
	};
}
