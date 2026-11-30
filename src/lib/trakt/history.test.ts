import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { continueWatching, type WatchState } from "@/lib/profiles/watch";
import {
	mergeTraktHistory,
	parseEpisodeHistory,
	parsePlayback,
	parseWatchedMovies,
} from "./history";

const empty = (): WatchState => ({ titles: {}, entries: {} });
const day = 24 * 60 * 60 * 1000;
const now = Date.parse("2026-11-30T12:00:00Z");
const iso = (at: number) => new Date(at).toISOString();

describe("parsing Trakt's history", () => {
	it("reads watched movies by their TMDB IDs", () => {
		assert.deepEqual(
			parseWatchedMovies([
				{ last_watched_at: iso(now), movie: { ids: { tmdb: 603 } } },
				{ last_watched_at: iso(now), movie: { ids: { tmdb: null } } },
				{ last_watched_at: "never", movie: { ids: { tmdb: 604 } } },
			]),
			[{ type: "movie", id: 603, watchedAt: now }],
		);
	});

	it("reads each episode of the history as last watched", () => {
		const play = (season: number, number: number, at: number) => ({
			watched_at: iso(at),
			episode: { season, number },
			show: { ids: { tmdb: 1396 } },
		});
		assert.deepEqual(
			parseEpisodeHistory([
				play(1, 2, now),
				play(1, 1, now - day),
				play(1, 1, now - 2 * day),
				{ watched_at: iso(now), episode: { season: 1, number: 3 }, show: {} },
			]),
			[
				{
					type: "tv",
					id: 1396,
					episode: { season: 1, episode: 2 },
					watchedAt: now,
				},
				{
					type: "tv",
					id: 1396,
					episode: { season: 1, episode: 1 },
					watchedAt: now - day,
				},
			],
		);
	});

	it("reads paused movies and episodes with their runtimes", () => {
		assert.deepEqual(
			parsePlayback([
				{
					type: "movie",
					progress: 25,
					paused_at: iso(now),
					movie: { runtime: 120, ids: { tmdb: 603 } },
				},
				{
					type: "episode",
					progress: 50,
					paused_at: iso(now),
					episode: { season: 2, number: 3, runtime: 47 },
					show: { ids: { tmdb: 1396 } },
				},
				{ type: "episode", progress: 50, paused_at: iso(now) },
			]),
			[
				{
					type: "movie",
					id: 603,
					progress: 25,
					runtime: 7200,
					pausedAt: now,
				},
				{
					type: "tv",
					id: 1396,
					episode: { season: 2, episode: 3 },
					progress: 50,
					runtime: 2820,
					pausedAt: now,
				},
			],
		);
	});
});

describe("mergeTraktHistory", () => {
	it("adds what was watched on Trakt", () => {
		const state = empty();
		mergeTraktHistory(state, {
			watched: [{ type: "movie", id: 603, watchedAt: now - day }],
			paused: [],
		});
		assert.deepEqual(state.entries["movie:603"], {
			position: 0,
			duration: 0,
			watched: true,
			watchedAt: now - day,
			updatedAt: now - day,
			stream: undefined,
		});
		assert.equal(state.titles["movie:603"].hidden, undefined);
	});

	it("keeps what was played here later", () => {
		const state = empty();
		state.entries["movie:603"] = {
			position: 600,
			duration: 6000,
			watched: false,
			updatedAt: now,
		};
		mergeTraktHistory(state, {
			watched: [{ type: "movie", id: 603, watchedAt: now - day }],
			paused: [{ type: "movie", id: 603, progress: 50, pausedAt: now - day }],
		});
		const entry = state.entries["movie:603"];
		assert.equal(entry.position, 600);
		assert.equal(entry.watched, true);
		assert.equal(entry.watchedAt, now - day);
	});

	it("finishes what was watched to the end on Trakt later", () => {
		const state = empty();
		state.entries["movie:603"] = {
			position: 600,
			duration: 6000,
			watched: false,
			updatedAt: now - day,
		};
		mergeTraktHistory(state, {
			watched: [{ type: "movie", id: 603, watchedAt: now }],
			paused: [],
		});
		assert.equal(state.entries["movie:603"].position, 0);
		assert.equal(state.entries["movie:603"].duration, 6000);
	});

	it("takes this app's own scrobbles coming back as the same play", () => {
		const state = empty();
		state.entries["movie:603"] = {
			position: 600,
			duration: 6000,
			watched: false,
			updatedAt: now,
		};
		state.titles["movie:603"] = {
			type: "movie",
			id: 603,
			updatedAt: now,
			hidden: true,
		};
		mergeTraktHistory(state, {
			watched: [],
			paused: [
				{ type: "movie", id: 603, progress: 10.01, pausedAt: now + 1000 },
			],
		});
		assert.equal(state.entries["movie:603"].position, 600);
		assert.equal(state.titles["movie:603"].hidden, true);
	});

	it("resumes where it was paused on Trakt, by its runtime", () => {
		const state = empty();
		mergeTraktHistory(state, {
			watched: [],
			paused: [
				{
					type: "tv",
					id: 1396,
					episode: { season: 2, episode: 3 },
					progress: 50,
					runtime: 2800,
					pausedAt: now,
				},
				// No length to go by.
				{ type: "movie", id: 603, progress: 50, pausedAt: now },
			],
		});
		assert.equal(state.entries["tv:1396:2:3"].position, 1400);
		assert.equal(state.entries["movie:603"], undefined);
		assert.deepEqual(continueWatching(state)[0].episode, {
			season: 2,
			episode: 3,
		});
	});

	it("moves a show to the episode watched last", () => {
		const state = empty();
		mergeTraktHistory(state, {
			watched: [
				{
					type: "tv",
					id: 1396,
					episode: { season: 1, episode: 2 },
					watchedAt: now,
				},
				{
					type: "tv",
					id: 1396,
					episode: { season: 1, episode: 1 },
					watchedAt: now - day,
				},
			],
			paused: [],
		});
		assert.deepEqual(state.titles["tv:1396"].last, { season: 1, episode: 2 });
		assert.equal(state.titles["tv:1396"].updatedAt, now);
	});

	it("brings back a title hidden here when played on Trakt later", () => {
		const state = empty();
		state.titles["movie:603"] = {
			type: "movie",
			id: 603,
			updatedAt: now - day,
			hidden: true,
		};
		mergeTraktHistory(state, {
			watched: [],
			paused: [
				{ type: "movie", id: 603, progress: 50, runtime: 6000, pausedAt: now },
			],
		});
		assert.equal(state.titles["movie:603"].hidden, undefined);
	});
});
