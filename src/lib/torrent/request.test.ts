import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseTorrentRequest, serializeTorrentRequest } from "./request";

describe("torrent requests", () => {
	it("keep the tracker a torrent was found on", () => {
		const request = {
			uri: "magnet:?xt=urn:btih:abc",
			provider: "torrentio",
			account: undefined,
			tracker: "RARBG",
		};
		assert.deepEqual(
			parseTorrentRequest(serializeTorrentRequest(request)),
			request,
		);
	});

	it("read requests made before trackers were kept", () => {
		assert.deepEqual(
			parseTorrentRequest(
				JSON.stringify({ uri: "magnet:?xt=urn:btih:abc", provider: "ncore" }),
			),
			{
				uri: "magnet:?xt=urn:btih:abc",
				provider: "ncore",
				account: undefined,
				tracker: undefined,
			},
		);
		assert.deepEqual(parseTorrentRequest("magnet:?xt=urn:btih:abc"), {
			uri: "magnet:?xt=urn:btih:abc",
		});
	});
});
