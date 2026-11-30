import type { Torrent } from "webtorrent";
import { getSeedTotals, saveSeedTotals } from "./persistence";
import type { SeedOwner } from "./seed-owner";
import { addTotals, createMeter, type TransferTotals } from "./transfer-count";

// What a torrent transfers, counted the way its tracker counts it.
//
// WebTorrent counts every byte of a connection, protocol messages included,
// and reports the bytes its store holds as downloaded. Here only the data of
// pieces counts, from the peer protocol's own events, and the same numbers
// are both announced and shown. A tracker adds up what each session (each
// time the torrent is added) last announced, so the totals a seed record
// keeps are made of exactly that: what earlier sessions announced, plus what
// this one has announced so far. They go with the record when the torrent is
// removed.

interface Session {
	/** Piece data received and sent since the torrent was added. */
	received: number;
	sent: number;
	download: ReturnType<typeof createMeter>;
	upload: ReturnType<typeof createMeter>;
	/** Whose seed record keeps its totals, if one does. */
	owner?: SeedOwner;
	infoHash?: string;
	/** The record's totals before this session. */
	base: TransferTotals;
	/** The most its tracker confirmed having of this session. */
	confirmed: TransferTotals;
	/** Sent last, for trackers whose answers cannot be matched to it. */
	pending?: TransferTotals;
	/** The tracker client whose answers it follows. */
	watched?: object;
}

/** The parts of bittorrent-tracker's client and trackers used here. */
interface TrackerClient {
	_trackers: {
		announceUrl: string;
		_request?: (
			url: string,
			params: Record<string, unknown>,
			cb: (error: Error | null, data?: unknown) => void,
		) => unknown;
	}[];
	_getAnnounceOpts?: () => Record<string, number> | undefined;
	on(
		event: "update",
		listener: (response: { announce?: string }) => void,
	): void;
}

const trackerClientOf = (torrent: Torrent) =>
	(torrent as Torrent & { discovery?: { tracker?: TrackerClient } }).discovery
		?.tracker;

declare global {
	var transferSessions: WeakMap<Torrent, Session> | undefined;
}

if (!global.transferSessions) global.transferSessions = new WeakMap();
const sessions = global.transferSessions;

/**
 * Starts counting a torrent that was just added, before any peer connects.
 * Pass `announceOpts` as its `getAnnounceOpts`.
 */
export function trackTransfer(torrent: Torrent) {
	const session: Session = {
		received: 0,
		sent: 0,
		download: createMeter(),
		upload: createMeter(),
		base: { uploaded: 0, downloaded: 0 },
		confirmed: { uploaded: 0, downloaded: 0 },
	};
	sessions.set(torrent, session);
	torrent.on("wire", (wire) => {
		wire.on("download", (bytes) => {
			session.received += bytes;
			session.download.add(bytes);
		});
		wire.on("upload", (bytes) => {
			session.sent += bytes;
			session.upload.add(bytes);
		});
	});
	// Its tracker client exists by its first answer, before any count.
	torrent.on("trackerAnnounce", () => watchAnswers(torrent, session));
}

/**
 * Follows the answers of the torrent's first tracker, the account's own for
 * a private torrent, and confirms what each answered request carried. Other
 * trackers are not followed: they may answer while the account's does not.
 */
function watchAnswers(torrent: Torrent, session: Session) {
	const client = trackerClientOf(torrent);
	if (!client || session.watched === client) return;
	session.watched = client;
	const tracker = client._trackers[0];
	if (!tracker) return;
	const request = tracker._request?.bind(tracker);
	if (request && /^https?:/.test(tracker.announceUrl)) {
		tracker._request = (url, params, cb) =>
			request(url, params, (error, data) => {
				if (
					!error &&
					typeof params.uploaded === "number" &&
					typeof params.downloaded === "number"
				)
					confirm(session, {
						uploaded: params.uploaded,
						downloaded: params.downloaded,
					});
				cb(error, data);
			});
		return;
	}
	// Other trackers do not show what an answer is to: the last request.
	client.on("update", (response) => {
		if (response.announce === tracker.announceUrl && session.pending)
			confirm(session, session.pending);
	});
}

/**
 * Keeps a torrent's totals in its seed record while the record is `owner`'s,
 * the account it announces as. Call once the record is claimed. Without one,
 * what it transfers is known for as long as it is loaded.
 */
export function keepTransferTotals(torrent: Torrent, owner: SeedOwner) {
	const session = sessions.get(torrent);
	if (!session || session.owner) return;
	const base = getSeedTotals(torrent.infoHash, owner);
	if (!base) return;
	session.owner = owner;
	session.infoHash = torrent.infoHash;
	session.base = base;
	save(session);
}

/**
 * Takes what a tracker confirmed. Counts only grow, so an answer to an older
 * request arriving late changes nothing.
 */
function confirm(session: Session, announced: TransferTotals) {
	const { confirmed } = session;
	if (
		announced.uploaded < confirmed.uploaded ||
		announced.downloaded < confirmed.downloaded
	)
		return;
	session.confirmed = announced;
	save(session);
}

function save(session: Session) {
	if (!session.owner || !session.infoHash) return;
	saveSeedTotals(
		session.infoHash,
		session.owner,
		addTotals(session.base, session.confirmed),
	);
}

const counted = (session: Session): TransferTotals => ({
	uploaded: session.sent,
	downloaded: session.received,
});

/** What a torrent tells its trackers, for its `getAnnounceOpts` option. */
export function announceOpts(this: Torrent) {
	const session = sessions.get(this);
	if (!session) return {};
	// Before the request goes out, so that its answer is followed.
	watchAnswers(this, session);
	session.pending = counted(session);
	return { ...session.pending };
}

/**
 * Makes the announce a torrent sends when it is destroyed carry its counts.
 * WebTorrent sends none once a torrent is destroyed, which the tracker reads
 * as zero, so everything since the last announce would be lost to it. Call
 * right before destroying the torrent.
 *
 * This announce is taken as received when it is sent: its answer is never
 * read, the tracker being destroyed by then, and a slow one is cut off after
 * a second, often after the tracker already has it.
 */
export function prepareFinalAnnounce(torrent: Torrent) {
	const session = sessions.get(torrent);
	const client = trackerClientOf(torrent);
	if (!session || !client || torrent.destroyed) return;
	const left = Math.max(torrent.length - torrent.downloaded, 0);
	client._getAnnounceOpts = () => {
		const final = counted(session);
		confirm(session, final);
		return { ...final, left };
	};
}

/** What a torrent transfers now, and its totals as the tracker will have them. */
export function getTransfer(torrent: Torrent) {
	const session = sessions.get(torrent);
	if (!session)
		return { uploaded: 0, downloaded: 0, uploadSpeed: 0, downloadSpeed: 0 };
	return {
		...addTotals(session.base, counted(session)),
		uploadSpeed: session.upload.rate(),
		downloadSpeed: session.download.rate(),
	};
}
