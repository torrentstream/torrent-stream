import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { WatchState } from "@/lib/profiles/watch";
import {
	historyRequest,
	markChange,
	parseHistoryChange,
	removesPlayback,
	showMarkChange,
} from "./changes";

const now = Date.parse("2026-11-30T12:00:00Z");
const watched = { position: 0, duration: 0, watched: true, updatedAt: 1 };
const state = (entries: WatchState["entries"] = {}): WatchState => ({
	titles: {},
	entries,
});

describe("hand marks", () => {
	it("add a play only for what was not watched yet", () => {
		assert.deepEqual(markChange(state(), "movie", 603, undefined, now), {
			kind: "add",
			type: "movie",
			id: 603,
			episodes: undefined,
			watchedAt: now,
		});
		assert.equal(
			markChange(state({ "movie:603": watched }), "movie", 603, undefined, now),
			undefined,
		);
	});

	it("add a play for what is watched here but not on Trakt", () => {
		const before = state({ "movie:603": watched });
		const missing = () => false;
		assert.equal(
			markChange(before, "movie", 603, undefined, now, missing)?.kind,
			"add",
		);
		// Not known: as if Trakt had it.
		assert.equal(
			markChange(before, "movie", 603, undefined, now, () => undefined),
			undefined,
		);
	});

	it("add the episodes of a show not watched yet", () => {
		const before = state({ "tv:1396:1:1": watched });
		assert.deepEqual(
			showMarkChange(
				before,
				{ id: 1396, seasonEpisodes: { "1": 2, "2": 1 } },
				now,
			),
			{
				kind: "add",
				type: "tv",
				id: 1396,
				episodes: [
					{ season: 1, episode: 2 },
					{ season: 2, episode: 1 },
				],
				watchedAt: now,
			},
		);
		assert.equal(
			showMarkChange(before, { id: 1396, seasonEpisodes: { "1": 1 } }, now),
			undefined,
		);
	});
});

describe("historyRequest", () => {
	it("adds a movie with when it was watched", () => {
		assert.deepEqual(
			historyRequest({ kind: "add", type: "movie", id: 603, watchedAt: now }),
			{
				path: "/sync/history",
				body: {
					movies: [
						{ ids: { tmdb: 603 }, watched_at: "2026-11-30T12:00:00.000Z" },
					],
				},
			},
		);
	});

	it("adds episodes by season", () => {
		const { body } = historyRequest({
			kind: "add",
			type: "tv",
			id: 1396,
			episodes: [
				{ season: 1, episode: 1 },
				{ season: 1, episode: 2 },
				{ season: 2, episode: 1 },
			],
			watchedAt: now,
		});
		const at = "2026-11-30T12:00:00.000Z";
		assert.deepEqual(body, {
			shows: [
				{
					ids: { tmdb: 1396 },
					seasons: [
						{
							number: 1,
							episodes: [
								{ number: 1, watched_at: at },
								{ number: 2, watched_at: at },
							],
						},
						{ number: 2, episodes: [{ number: 1, watched_at: at }] },
					],
				},
			],
		});
	});

	it("removes an episode, or all of a show", () => {
		assert.deepEqual(
			historyRequest({
				kind: "remove",
				type: "tv",
				id: 1396,
				episode: { season: 2, episode: 3 },
			}),
			{
				path: "/sync/history/remove",
				body: {
					shows: [
						{
							ids: { tmdb: 1396 },
							seasons: [{ number: 2, episodes: [{ number: 3 }] }],
						},
					],
				},
			},
		);
		assert.deepEqual(
			historyRequest({ kind: "remove", type: "tv", id: 1396 }).body,
			{ shows: [{ ids: { tmdb: 1396 } }] },
		);
	});
});

describe("removesPlayback", () => {
	const episode = {
		type: "episode",
		show: { ids: { tmdb: 1396 } },
		episode: { season: 2, number: 3 },
	};

	it("matches the paused position of what is removed", () => {
		const ref = { season: 2, episode: 3 };
		assert.equal(
			removesPlayback(
				{ kind: "remove", type: "tv", id: 1396, episode: ref },
				episode,
			),
			true,
		);
		assert.equal(
			removesPlayback({ kind: "remove", type: "tv", id: 1396 }, episode),
			true,
		);
		assert.equal(
			removesPlayback(
				{
					kind: "remove",
					type: "tv",
					id: 1396,
					episode: { season: 2, episode: 4 },
				},
				episode,
			),
			false,
		);
		assert.equal(
			removesPlayback(
				{ kind: "remove", type: "movie", id: 603 },
				{ type: "movie", movie: { ids: { tmdb: 603 } } },
			),
			true,
		);
	});

	it("leaves paused positions alone when adding", () => {
		assert.equal(
			removesPlayback(
				{ kind: "add", type: "movie", id: 603, watchedAt: now },
				{ type: "movie", movie: { ids: { tmdb: 603 } } },
			),
			false,
		);
	});
});

describe("parseHistoryChange", () => {
	it("reads back what was queued", () => {
		const changes = [
			{ kind: "add", type: "movie", id: 603, watchedAt: now },
			{
				kind: "add",
				type: "tv",
				id: 1396,
				episodes: [{ season: 1, episode: 1 }],
				watchedAt: now,
			},
			{ kind: "remove", type: "tv", id: 1396, episode: undefined },
		] as const;
		for (const change of changes) {
			// As the file has it: without undefined fields.
			const saved = JSON.parse(JSON.stringify(change));
			assert.deepEqual(
				JSON.parse(JSON.stringify(parseHistoryChange(saved))),
				saved,
			);
		}
	});

	it("drops what does not read", () => {
		for (const bad of [
			null,
			{ kind: "add", type: "tv", id: 1, episodes: [], watchedAt: now },
			{ kind: "add", type: "movie", id: 1 },
			{ kind: "move", type: "movie", id: 1 },
			{ kind: "remove", type: "book", id: 1 },
		])
			assert.equal(parseHistoryChange(bad), undefined);
	});
});
