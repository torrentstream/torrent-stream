import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TorrentFormat } from "@/lib/media/format";
import { pickAutoplay } from "./autoplay";

const stream = (language: string, ...formats: TorrentFormat[]) => ({
	language,
	formats,
});

describe("pickAutoplay", () => {
	const options = { languages: ["hu", "en"], maxQuality: "1080p" as const };

	it("takes the best stream in the first language, up to the max quality", () => {
		const streams = [
			stream("en", TorrentFormat["4K"], TorrentFormat.BluRay),
			stream("en", TorrentFormat["1080p"], TorrentFormat.BluRay),
			stream("hu", TorrentFormat["4K"], TorrentFormat.Web),
			stream("hu", TorrentFormat["720p"], TorrentFormat.Web),
			stream("hu", TorrentFormat["1080p"], TorrentFormat.Web),
		];
		assert.equal(pickAutoplay(streams, options), 4);
		assert.equal(pickAutoplay(streams, { ...options, maxQuality: "4k" }), 2);
	});

	it("falls back to the next language and lower qualities", () => {
		const streams = [
			stream("en", TorrentFormat["4K"], TorrentFormat.BluRay),
			stream("en", TorrentFormat.DVD),
			stream("en", TorrentFormat["720p"], TorrentFormat.Web),
		];
		assert.equal(pickAutoplay(streams, options), 2);
		assert.equal(pickAutoplay(streams, { ...options, maxQuality: "sd" }), 1);
	});

	it("leaves out HDR and remuxes unless allowed", () => {
		const streams = [
			stream("hu", TorrentFormat["1080p"], TorrentFormat.DolbyVision),
			stream(
				"hu",
				TorrentFormat["1080p"],
				TorrentFormat.BluRay,
				TorrentFormat.Remux,
			),
			stream("hu", TorrentFormat["1080p"], TorrentFormat.HDR),
			stream("hu", TorrentFormat["1080p"], TorrentFormat.Web),
		];
		assert.equal(pickAutoplay(streams, options), 0);
		assert.equal(pickAutoplay(streams, { ...options, allowHdr: false }), 1);
		assert.equal(
			pickAutoplay(streams, {
				...options,
				allowHdr: false,
				allowRemux: false,
			}),
			3,
		);
	});

	it("never picks cams, screeners or nothing that fits", () => {
		assert.equal(
			pickAutoplay(
				[
					stream("hu", TorrentFormat.Cam),
					stream("hu", TorrentFormat["1080p"], TorrentFormat.Screener),
				],
				options,
			),
			undefined,
		);
		assert.equal(pickAutoplay([], options), undefined);
	});
});
