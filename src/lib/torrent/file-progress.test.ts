import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileDownloaded, type PieceLayout } from "./file-progress";

const pieceLength = 16384;

function layout(held: number[], lastPieceLength = pieceLength): PieceLayout {
	return {
		pieceLength,
		lastPieceLength,
		pieceCount: held.length,
		held: (index) => held[index],
	};
}

describe("fileDownloaded", () => {
	// Three files over seven pieces: the first ends on a piece boundary, the
	// last shares its only piece with the second and ends the torrent.
	const files = [
		{ offset: 0, length: pieceLength * 4 },
		{ offset: pieceLength * 4, length: pieceLength * 2 + 100 },
		{ offset: pieceLength * 6 + 100, length: pieceLength - 100 },
	];

	it("counts every byte of a complete torrent", () => {
		const complete = layout(Array(7).fill(pieceLength));
		for (const file of files)
			assert.equal(fileDownloaded(file, complete), file.length);
	});

	it("counts nothing of an empty torrent", () => {
		const empty = layout(Array(7).fill(0));
		for (const file of files) assert.equal(fileDownloaded(file, empty), 0);
	});

	it("counts a shared piece by what the file has of it", () => {
		const held = Array(7).fill(0);
		held[6] = pieceLength;
		assert.equal(fileDownloaded(files[1], layout(held)), 100);
		assert.equal(fileDownloaded(files[2], layout(held)), pieceLength - 100);
		assert.equal(fileDownloaded(files[0], layout(held)), 0);
	});

	it("counts a piece in progress by the same share", () => {
		const held = Array(7).fill(0);
		held[0] = pieceLength / 2;
		assert.equal(fileDownloaded(files[0], layout(held)), pieceLength / 2);
	});

	it("uses the length of a shorter last piece", () => {
		const file = { offset: 0, length: pieceLength + 10 };
		assert.equal(
			fileDownloaded(file, layout([pieceLength, 10], 10)),
			pieceLength + 10,
		);
	});

	it("counts nothing of an empty file", () => {
		assert.equal(fileDownloaded({ offset: 5, length: 0 }, layout([5])), 0);
	});
});
