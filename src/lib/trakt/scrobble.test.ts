import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ProgressInput } from "@/lib/profiles/watch";
import { ScrobbleFilter, scrobbleFor } from "./scrobble";

const movie: ProgressInput = {
	type: "movie",
	id: 603,
	position: 600,
	duration: 6000,
	playing: true,
};
const episode: ProgressInput = {
	type: "tv",
	id: 1396,
	episode: { season: 2, episode: 5 },
	position: 300,
	duration: 3000,
	playing: true,
};

describe("scrobbleFor", () => {
	it("starts a movie playing, by its TMDB ID", () => {
		assert.deepEqual(scrobbleFor(movie), {
			action: "start",
			key: "movie:603",
			body: { movie: { ids: { tmdb: 603 } }, progress: 10 },
		});
	});

	it("names an episode by its show and number", () => {
		assert.deepEqual(scrobbleFor(episode)?.body, {
			show: { ids: { tmdb: 1396 } },
			episode: { season: 2, number: 5 },
			progress: 10,
		});
	});

	it("pauses when the player is paused or closed", () => {
		assert.equal(scrobbleFor({ ...movie, playing: false })?.action, "pause");
	});

	it("stops once it counts as watched", () => {
		assert.equal(scrobbleFor({ ...movie, position: 5600 })?.action, "stop");
		assert.deepEqual(
			scrobbleFor({ ...movie, position: 6000, watched: true, playing: false }),
			{
				action: "stop",
				key: "movie:603",
				body: { movie: { ids: { tmdb: 603 } }, progress: 100 },
			},
		);
	});

	it("says nothing of glances, hand marks or unknown lengths", () => {
		assert.equal(scrobbleFor({ ...movie, position: 10 }), undefined);
		assert.equal(
			scrobbleFor({ ...movie, position: 0, watched: true, byHand: true }),
			undefined,
		);
		assert.equal(
			scrobbleFor({ ...movie, position: 0, duration: 0, watched: true }),
			undefined,
		);
	});
});

describe("ScrobbleFilter", () => {
	const start = scrobbleFor(movie);
	const pause = scrobbleFor({ ...movie, playing: false });
	assert.ok(start && pause);

	it("lets through only changes", () => {
		const filter = new ScrobbleFilter();
		assert.equal(filter.take("a", start, 0), true);
		assert.equal(filter.take("a", start, 10_000), false);
		assert.equal(filter.take("a", pause, 20_000), true);
		assert.equal(filter.take("a", pause, 30_000), false);
		assert.equal(filter.take("a", start, 40_000), true);
	});

	it("starts again once Trakt's start may have run out", () => {
		const filter = new ScrobbleFilter();
		filter.take("a", start, 0);
		assert.equal(filter.take("a", start, 11 * 60 * 1000), true);
	});

	it("keeps profiles apart, and forgets one on request", () => {
		const filter = new ScrobbleFilter();
		filter.take("a", start, 0);
		assert.equal(filter.take("b", start, 0), true);
		filter.forget("a");
		assert.equal(filter.take("a", start, 1), true);
	});
});
