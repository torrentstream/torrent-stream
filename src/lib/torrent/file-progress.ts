/** A file's place in its torrent. */
export interface FileSpan {
	offset: number;
	length: number;
}

/** A torrent's pieces, and how many bytes of each it has. */
export interface PieceLayout {
	pieceLength: number;
	lastPieceLength: number;
	pieceCount: number;
	/** Bytes of a piece that are here: all of a verified one's. */
	held(index: number): number;
}

/**
 * Bytes of a file that are downloaded. WebTorrent's own count takes a whole
 * piece off a file that ends on a piece boundary, so it is counted here: a
 * verified piece by what it shares with the file, one in progress by the
 * same share of what has arrived.
 */
export function fileDownloaded(file: FileSpan, layout: PieceLayout) {
	const { pieceLength, lastPieceLength, pieceCount } = layout;
	if (!(file.length > 0) || !(pieceLength > 0)) return 0;
	const fileEnd = file.offset + file.length;
	const first = Math.floor(file.offset / pieceLength);
	const last = Math.min(
		Math.floor((fileEnd - 1) / pieceLength),
		pieceCount - 1,
	);
	let downloaded = 0;
	for (let index = first; index <= last; index++) {
		const start = index * pieceLength;
		const length = index === pieceCount - 1 ? lastPieceLength : pieceLength;
		const shared =
			Math.min(start + length, fileEnd) - Math.max(start, file.offset);
		if (shared <= 0 || length <= 0) continue;
		const held = Math.min(Math.max(layout.held(index), 0), length);
		downloaded +=
			held === length ? shared : Math.floor((held * shared) / length);
	}
	return Math.min(downloaded, file.length);
}
