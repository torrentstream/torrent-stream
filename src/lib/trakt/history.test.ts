import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { continueWatching, type WatchState } from "@/lib/profiles/watch";
import {
	followTraktRemovals,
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

	it("leaves what Trakt has the same as here untouched", () => {
		const state = empty();
		const history = {
			watched: [{ type: "movie" as const, id: 603, watchedAt: now - day }],
			paused: [],
		};
		mergeTraktHistory(state, history);
		const entry = state.entries["movie:603"];
		const title = state.titles["movie:603"];
		mergeTraktHistory(state, history);
		assert.equal(state.entries["movie:603"], entry);
		assert.equal(state.titles["movie:603"], title);
	});

	it("keeps what was played here later", () => {
		const state = empty();
		state.entries["movie:603"] = {
			position: 600,
			duration: 6000,
			watched: false,
			updatedAt: now,
			stream: { name: "1080p", url: "/api/file/abc?s=1&f=0" },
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

	it("takes Trakt's date for what was not played here, also an earlier one", () => {
		const state = empty();
		const imported = {
			position: 0,
			duration: 0,
			watched: true,
			watchedAt: now,
			updatedAt: now,
		};
		state.entries["movie:603"] = imported;
		state.entries["movie:604"] = {
			...imported,
			stream: { name: "1080p", url: "/api/file/abc?s=1&f=0" },
		};
		mergeTraktHistory(state, {
			watched: [
				{ type: "movie", id: 603, watchedAt: now - day },
				{ type: "movie", id: 604, watchedAt: now - day },
			],
			paused: [],
		});
		assert.equal(state.entries["movie:603"].watchedAt, now - day);
		assert.equal(state.entries["movie:603"].updatedAt, now - day);
		// Played here: the later date stays.
		assert.equal(state.entries["movie:604"].watchedAt, now);
	});

	it("follows a show re-dated on Trakt to its episode watched last", () => {
		const state = empty();
		const minute = 60 * 1000;
		const imported = (at: number) => ({
			position: 0,
			duration: 0,
			watched: true,
			watchedAt: at,
			updatedAt: at,
		});
		// Imported out of order: the season stops at its first episode.
		state.entries["tv:1396:1:1"] = imported(now + 2 * minute);
		state.entries["tv:1396:1:2"] = imported(now + minute);
		state.entries["tv:1396:1:3"] = imported(now);
		state.titles["tv:1396"] = {
			type: "tv",
			id: 1396,
			last: { season: 1, episode: 1 },
			updatedAt: now + 2 * minute,
		};
		const episode = (number: number, watchedAt: number) => ({
			type: "tv" as const,
			id: 1396,
			episode: { season: 1, episode: number },
			watchedAt,
		});
		mergeTraktHistory(state, {
			watched: [
				episode(1, now),
				episode(2, now + minute),
				episode(3, now + 2 * minute),
			],
			paused: [],
		});
		assert.deepEqual(state.titles["tv:1396"].last, { season: 1, episode: 3 });
		assert.equal(state.titles["tv:1396"].updatedAt, now + 2 * minute);
	});

	it("keeps a show at the episode played here last", () => {
		const state = empty();
		state.entries["tv:1396:1:1"] = {
			position: 600,
			duration: 3000,
			watched: false,
			updatedAt: now + day,
			stream: { name: "1080p", url: "/api/file/abc?s=1&f=0" },
		};
		state.titles["tv:1396"] = {
			type: "tv",
			id: 1396,
			last: { season: 1, episode: 1 },
			updatedAt: now + day,
		};
		mergeTraktHistory(state, {
			watched: [
				{
					type: "tv",
					id: 1396,
					episode: { season: 1, episode: 2 },
					watchedAt: now,
				},
			],
			paused: [],
		});
		assert.deepEqual(state.titles["tv:1396"].last, { season: 1, episode: 1 });
	});

	it("moves a show to an episode marked minutes after the one before", () => {
		const state = empty();
		const episode = (number: number, watchedAt: number) => ({
			type: "tv" as const,
			id: 1396,
			episode: { season: 1, episode: number },
			watchedAt,
		});
		const minute = 60 * 1000;
		mergeTraktHistory(state, {
			watched: [episode(1, now), episode(2, now + 2 * minute)],
			paused: [],
		});
		assert.deepEqual(state.titles["tv:1396"].last, { season: 1, episode: 2 });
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

describe("followTraktRemovals", () => {
	const watched = (updatedAt: number) => ({
		position: 0,
		duration: 6000,
		watched: true,
		watchedAt: updatedAt,
		updatedAt,
	});
	const paused = (updatedAt: number, isWatched = false) => ({
		position: 600,
		duration: 6000,
		watched: isWatched,
		updatedAt,
	});
	const withTitle = (state: WatchState, key: string) => {
		const [type, id] = key.split(":");
		state.titles[`${type}:${id}`] = {
			type: type as "movie" | "tv",
			id: Number(id),
			updatedAt: 1,
		};
		return state;
	};

	it("unwatches what was deleted from Trakt's history", () => {
		const state = withTitle(empty(), "movie:603");
		state.entries["movie:603"] = watched(now - day);
		followTraktRemovals(
			state,
			{ watched: [{ key: "movie:603", since: now }] },
			new Set(),
		);
		assert.equal(state.entries["movie:603"], undefined);
		assert.equal(state.titles["movie:603"], undefined);
	});

	it("keeps what was played here since Trakt last had it", () => {
		const state = withTitle(empty(), "movie:603");
		state.entries["movie:603"] = watched(now + 1);
		followTraktRemovals(
			state,
			{ watched: [{ key: "movie:603", since: now }] },
			new Set(),
		);
		assert.ok(state.entries["movie:603"]);
	});

	it("unwatches a deleted episode, leaving the rest of the show", () => {
		const state = withTitle(empty(), "tv:1396");
		state.entries["tv:1396:1:1"] = watched(now - day);
		state.entries["tv:1396:1:2"] = watched(now - day);
		followTraktRemovals(
			state,
			{ watched: [{ key: "tv:1396:1:2", since: now }] },
			new Set(),
		);
		assert.deepEqual(Object.keys(state.entries), ["tv:1396:1:1"]);
	});

	it("forgets where a deleted paused one was", () => {
		const state = withTitle(empty(), "movie:603");
		state.entries["movie:603"] = paused(now - day);
		state.entries["movie:604"] = paused(now - day, true);
		followTraktRemovals(
			state,
			{
				paused: [
					{ key: "movie:603", since: now },
					{ key: "movie:604", since: now },
				],
			},
			new Set(),
		);
		assert.equal(state.entries["movie:603"], undefined);
		// Watched before: it stays watched, without the position.
		assert.equal(state.entries["movie:604"].position, 0);
		assert.equal(state.entries["movie:604"].watched, true);
	});

	it("takes a paused one Trakt now has as watched as finished", () => {
		const state = withTitle(empty(), "movie:603");
		state.entries["movie:603"] = paused(now - day);
		followTraktRemovals(
			state,
			{ paused: [{ key: "movie:603", since: now }] },
			new Set(["movie:603"]),
		);
		assert.equal(state.entries["movie:603"].position, 600);
	});
});
