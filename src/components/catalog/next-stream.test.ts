import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { StremioStream } from "@/lib/search/stremio";
import { pickNextStream } from "./next-stream";

function stream(
	id: string,
	quality: string,
	language: string,
	release: string,
): StremioStream {
	return {
		name: quality,
		url: `/api/file/${id}`,
		description: `${release}\n💾 1 GB ⬆️ 10\n🏳️ ${language} ⚙️ Tracker`,
		behaviorHints: { bingeGroup: release },
	};
}

const current = stream("a", "1080p", "English", "Show.S01.1080p.WEB-GRP");

describe("pickNextStream", () => {
	it("keeps the same release when it has the next episode", () => {
		const candidates = [
			stream("b", "4K", "English", "Show.S01.2160p"),
			stream("c", "1080p", "English", "Other.1080p"),
			stream("d", "1080p", "English", "Show.S01.1080p.WEB-GRP"),
		];
		assert.equal(pickNextStream(candidates, current)?.url, "/api/file/d");
	});

	it("otherwise takes the best stream of the same quality and language", () => {
		const candidates = [
			stream("b", "4K", "English", "X"),
			stream("c", "1080p", "Hungarian", "Y"),
			stream("d", "1080p", "English", "Z"),
			stream("e", "1080p", "English", "W"),
		];
		assert.equal(pickNextStream(candidates, current)?.url, "/api/file/d");
	});

	it("does not switch quality or language", () => {
		const candidates = [
			stream("b", "4K", "English", "X"),
			stream("c", "720p", "English", "Y"),
			stream("d", "1080p", "Hungarian", "Z"),
		];
		assert.equal(pickNextStream(candidates, current), undefined);
	});

	it("skips streams without a URL", () => {
		const unplayable = {
			...stream("b", "1080p", "English", "X"),
			url: undefined,
		};
		assert.equal(pickNextStream([unplayable], current), undefined);
	});
});
