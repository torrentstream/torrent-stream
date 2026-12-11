import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Resolution } from "@/lib/media/format";
import { streamComparator } from "./sort";

const stream = (
	name: string,
	resolution: Resolution,
	language: string,
	score: number,
	seeds: number,
) => ({ name, resolution, language, score, seeds, provider: "ncore" });

describe("stream order", () => {
	const streams = [
		stream("1080p English BluRay", Resolution["1080p"], "en", 2500, 90),
		stream("1080p Hungarian Web", Resolution["1080p"], "hu", 2400, 50),
		stream("4K English Web", Resolution["4K"], "en", 3400, 10),
		stream(
			"1080p Hungarian BluRay, few seeds",
			Resolution["1080p"],
			"hu",
			2500,
			3,
		),
		stream("1080p Hungarian BluRay", Resolution["1080p"], "hu", 2500, 40),
		stream("720p Hungarian Web", Resolution["720p"], "hu", 1400, 100),
		stream("1080p Hungarian Cam", Resolution.Cam, "hu", -3000, 500),
		stream("4K English Screener", Resolution.Cam, "en", -1000, 5),
		stream(
			"Hungarian, quality unknown",
			Resolution.Unknown,
			"hu",
			-Infinity,
			80,
		),
	];

	it("puts the best Hungarian release of each resolution first", () => {
		const sorted = [...streams].sort(
			streamComparator(
				["resolution", "language", "quality", "seeds", "provider"],
				["hu", "en"],
				["ncore"],
			),
		);
		assert.deepEqual(
			sorted.map(({ name }) => name),
			[
				"4K English Web",
				"1080p Hungarian BluRay",
				"1080p Hungarian BluRay, few seeds",
				"1080p Hungarian Web",
				"1080p English BluRay",
				"720p Hungarian Web",
				"1080p Hungarian Cam",
				"4K English Screener",
				"Hungarian, quality unknown",
			],
		);
	});

	it("ranks as before with resolution ahead of quality", () => {
		const order = (first: "resolution" | "quality") =>
			[...streams]
				.sort(
					streamComparator(
						first === "resolution"
							? ["resolution", "quality", "seeds", "language", "provider"]
							: ["quality", "seeds", "language", "provider", "resolution"],
						["hu", "en"],
						["ncore"],
					),
				)
				.map(({ name }) => name);
		assert.deepEqual(order("resolution"), order("quality"));
	});
});
