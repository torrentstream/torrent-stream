import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyProgress,
	caughtUpShows,
	cleanProfileName,
	clearProgress,
	continueEpisode,
	continueSince,
	continueWatching,
	entryKey,
	episodeAfter,
	episodeBefore,
	isProfileId,
	markShowWatched,
	parseProgressInput,
	parseShowInput,
	parseStream,
	progressShare,
	regularSeasonEpisodes,
	resumePosition,
	titleWatch,
	type WatchState,
	watchedPosition,
} from "./watch";

const empty = (): WatchState => ({ titles: {}, entries: {} });
const movie = { type: "movie" as const, id: 603 };
const show = { type: "tv" as const, id: 1396 };

describe("isProfileId", () => {
	it("takes 8 lowercase hex characters", () => {
		assert.equal(isProfileId("a1b2c3d4"), true);
		assert.equal(isProfileId("a1b2c3d4e5f60718"), false);
		assert.equal(isProfileId("A1B2C3D4"), false);
		assert.equal(isProfileId("a1b2c3"), false);
		assert.equal(isProfileId(12345678), false);
	});
});

describe("episodeBefore and episodeAfter", () => {
	const counts = { 1: 8, 2: 0, 3: 10 };
	it("step within a season", () => {
		assert.deepEqual(episodeBefore({ season: 1, episode: 3 }, counts), {
			season: 1,
			episode: 2,
		});
		assert.deepEqual(episodeAfter({ season: 1, episode: 3 }, counts), {
			season: 1,
			episode: 4,
		});
	});
	it("step across seasons, past one without episodes", () => {
		assert.deepEqual(episodeBefore({ season: 3, episode: 1 }, counts), {
			season: 1,
			episode: 8,
		});
	});
	it("stop at the ends and at specials", () => {
		assert.equal(episodeBefore({ season: 1, episode: 1 }, counts), undefined);
		assert.equal(episodeAfter({ season: 3, episode: 10 }, counts), undefined);
		assert.equal(episodeBefore({ season: 0, episode: 2 }, counts), undefined);
	});
});

describe("resumePosition", () => {
	const entry = { position: 600, duration: 6000, watched: false, updatedAt: 1 };

	it("resumes from the saved position", () => {
		assert.equal(resumePosition(entry), 600);
	});

	it("starts over near the start and after the end", () => {
		assert.equal(resumePosition({ ...entry, position: 20 }), undefined);
		assert.equal(
			resumePosition({ ...entry, watched: true, position: 0 }),
			undefined,
		);
		assert.equal(resumePosition(undefined), undefined);
	});
});

describe("progressShare", () => {
	it("is the watched share of the video", () => {
		const entry = {
			position: 1500,
			duration: 6000,
			watched: false,
			updatedAt: 1,
		};
		assert.equal(progressShare(entry), 0.25);
		assert.equal(progressShare({ ...entry, duration: 0 }), undefined);
		assert.equal(progressShare({ ...entry, watched: true }), undefined);
	});
});

describe("applyProgress", () => {
	it("records the position and the title", () => {
		const state = empty();
		applyProgress(state, { ...movie, position: 600, duration: 6000 }, 10);
		assert.deepEqual(state.entries["movie:603"], {
			position: 600,
			duration: 6000,
			watched: false,
			watchedAt: undefined,
			updatedAt: 10,
			stream: undefined,
		});
		assert.deepEqual(state.titles["movie:603"], {
			type: "movie",
			id: 603,
			last: undefined,
			seasonEpisodes: undefined,
			updatedAt: 10,
			hidden: undefined,
		});
	});

	it("marks the video watched near its end", () => {
		const state = empty();
		applyProgress(state, { ...movie, position: 5600, duration: 6000 }, 10);
		assert.equal(state.entries["movie:603"].watched, true);
		assert.equal(state.entries["movie:603"].position, 0);
	});

	it("dates when it was last watched", () => {
		const state = empty();
		applyProgress(state, { ...movie, position: 600, duration: 6000 }, 10);
		assert.equal(state.entries["movie:603"].watchedAt, undefined);
		applyProgress(state, { ...movie, position: 5600, duration: 6000 }, 20);
		assert.equal(state.entries["movie:603"].watchedAt, 20);
		// Played again, it keeps the date until it is finished again.
		applyProgress(state, { ...movie, position: 600, duration: 6000 }, 30);
		assert.equal(state.entries["movie:603"].watchedAt, 20);
		applyProgress(state, { ...movie, position: 6000, duration: 6000 }, 40);
		assert.equal(state.entries["movie:603"].watchedAt, 40);
	});

	it("keeps the date of a watched video marked again by hand", () => {
		const state = empty();
		const mark = { ...movie, position: 0, duration: 0, watched: true };
		applyProgress(state, { ...mark, byHand: true }, 10);
		assert.equal(state.entries["movie:603"].watchedAt, 10);
		applyProgress(state, { ...mark, byHand: true }, 20);
		assert.equal(state.entries["movie:603"].watchedAt, 10);
	});

	it("marks an episode watched 2 minutes before its end at the latest", () => {
		assert.equal(watchedPosition(3600, true), 3480);
		assert.equal(Math.round(watchedPosition(1250, true)), 1150);
		assert.equal(watchedPosition(6000, false), 5520);
	});

	it("remembers the last episode and the episodes of a show", () => {
		const state = empty();
		applyProgress(
			state,
			{
				...show,
				episode: { season: 1, episode: 7 },
				seasonEpisodes: { "1": 7, "2": 13 },
				position: 100,
				duration: 2800,
			},
			10,
		);
		assert.deepEqual(state.titles["tv:1396"].last, { season: 1, episode: 7 });
		assert.deepEqual(state.titles["tv:1396"].seasonEpisodes, {
			"1": 7,
			"2": 13,
		});
	});

	it("keeps the stream and counts when a report leaves them out", () => {
		const state = empty();
		const episode = { season: 1, episode: 2 };
		const stream = { name: "1080p", url: "/api/file/abc?s=1&f=0" };
		applyProgress(
			state,
			{
				...show,
				episode,
				seasonEpisodes: { "1": 8 },
				stream,
				position: 100,
				duration: 2800,
			},
			10,
		);
		applyProgress(
			state,
			{ ...show, episode, position: 200, duration: 2800 },
			20,
		);
		assert.deepEqual(state.entries["tv:1396:1:2"].stream, stream);
		assert.deepEqual(state.titles["tv:1396"].seasonEpisodes, { "1": 8 });
	});

	it("ignores the first seconds of playback", () => {
		const state = empty();
		applyProgress(
			state,
			{
				...show,
				episode: { season: 1, episode: 2 },
				seasonEpisodes: { "1": 10 },
				position: 0,
				duration: 2800,
				watched: true,
			},
			10,
		);
		applyProgress(
			state,
			{
				...show,
				episode: { season: 1, episode: 3 },
				position: 12,
				duration: 2800,
			},
			20,
		);
		assert.equal(state.entries["tv:1396:1:3"], undefined);
		assert.deepEqual(continueWatching(state)[0].episode, {
			season: 1,
			episode: 3,
		});
		// Rewatching a few seconds keeps it watched.
		applyProgress(
			state,
			{
				...show,
				episode: { season: 1, episode: 2 },
				position: 5,
				duration: 2800,
			},
			30,
		);
		assert.equal(state.entries["tv:1396:1:2"].watched, true);
	});

	it("shows a hidden title again once it is played", () => {
		const state = empty();
		applyProgress(state, { ...movie, position: 600, duration: 6000 }, 10);
		state.titles["movie:603"].hidden = true;
		applyProgress(state, { ...movie, position: 700, duration: 6000 }, 20);
		assert.equal(state.titles["movie:603"].hidden, undefined);
	});
});

describe("continueWatching", () => {
	it("leaves out titles played before the window", () => {
		const day = 24 * 60 * 60 * 1000;
		const state = empty();
		applyProgress(state, { ...movie, position: 600, duration: 6000 }, 0);
		applyProgress(
			state,
			{
				...show,
				episode: { season: 1, episode: 1 },
				position: 3000,
				duration: 3000,
			},
			0,
		);
		const since = continueSince(7, 8 * day);
		assert.equal(since, day);
		assert.deepEqual(continueWatching(state, {}, since), []);
		assert.deepEqual(caughtUpShows(state, since), []);
		assert.equal(continueWatching(state, {}, continueSince(7, day)).length, 1);
		// 0 days: no limit.
		assert.equal(continueSince(0, 8 * day), undefined);
		assert.equal(continueWatching(state).length, 1);
	});

	it("lists unfinished movies and episodes, newest first", () => {
		const state = empty();
		applyProgress(state, { ...movie, position: 600, duration: 6000 }, 10);
		applyProgress(
			state,
			{
				...show,
				episode: { season: 1, episode: 2 },
				position: 300,
				duration: 2800,
			},
			20,
		);
		const items = continueWatching(state);
		assert.deepEqual(
			items.map((item) => [item.title.id, item.episode]),
			[
				[1396, { season: 1, episode: 2 }],
				[603, undefined],
			],
		);
	});

	it("moves a show on to its next episode once one is finished", () => {
		const state = empty();
		applyProgress(
			state,
			{
				...show,
				episode: { season: 1, episode: 2 },
				seasonEpisodes: { "1": 10 },
				position: 2800,
				duration: 2800,
			},
			10,
		);
		const [item] = continueWatching(state);
		assert.deepEqual(item.episode, { season: 1, episode: 3 });
		assert.equal(item.entry, undefined);
		assert.deepEqual(continueEpisode(state, 1396), { season: 1, episode: 3 });
	});

	it("drops finished movies, finished shows and hidden titles", () => {
		const state = empty();
		applyProgress(state, { ...movie, position: 6000, duration: 6000 }, 10);
		applyProgress(
			state,
			{
				...show,
				episode: { season: 5, episode: 16 },
				position: 3000,
				duration: 3000,
			},
			20,
		);
		assert.deepEqual(continueWatching(state), []);
		applyProgress(
			state,
			{
				...show,
				episode: { season: 5, episode: 16 },
				position: 60,
				duration: 3000,
			},
			30,
		);
		state.titles["tv:1396"].hidden = true;
		assert.deepEqual(continueWatching(state), []);
	});

	it("still continues a show taken off the row on its own page", () => {
		const state = empty();
		applyProgress(
			state,
			{
				...show,
				episode: { season: 1, episode: 2 },
				position: 300,
				duration: 2800,
			},
			10,
		);
		state.titles["tv:1396"].hidden = true;
		assert.deepEqual(continueWatching(state), []);
		assert.deepEqual(continueEpisode(state, 1396), { season: 1, episode: 2 });
		assert.equal(state.entries["tv:1396:1:2"].position, 300);
	});

	it("forgets an episode cleared by hand", () => {
		const state = empty();
		const episode = { season: 1, episode: 1 };
		applyProgress(
			state,
			{ ...show, episode, position: 300, duration: 2800 },
			10,
		);
		clearProgress(state, "tv", 1396, episode);
		assert.equal(state.entries[entryKey("tv", 1396, episode)], undefined);
		assert.deepEqual(continueWatching(state), []);
	});
});

describe("titleWatch", () => {
	const ep = (season: number, episode: number) => ({ season, episode });
	const seasonEpisodes = { "1": 10, "2": 10 };
	const watch = (season: number, episode: number) => ({
		...show,
		episode: ep(season, episode),
		seasonEpisodes,
		position: 0,
		duration: 0,
		watched: true,
	});

	it("shows how far into a movie it is, and when it is watched", () => {
		const state = empty();
		applyProgress(state, { ...movie, position: 1500, duration: 6000 }, 1);
		assert.deepEqual(titleWatch(state, "movie", 603), {
			watched: false,
			share: 0.25,
		});
		applyProgress(state, { ...movie, position: 6000, duration: 6000 }, 2);
		assert.deepEqual(titleWatch(state, "movie", 603), {
			watched: true,
			share: undefined,
		});
	});

	it("runs up to the furthest regular episode watched", () => {
		const state = empty();
		applyProgress(state, watch(2, 3), 1);
		applyProgress(state, watch(1, 1), 2);
		applyProgress(state, watch(0, 4), 3);
		assert.deepEqual(titleWatch(state, "tv", 1396), {
			watched: false,
			share: 13 / 20,
		});
	});

	it("is watched up to the last aired episode, until another airs", () => {
		const state = empty();
		applyProgress(state, watch(2, 10), 1);
		assert.deepEqual(titleWatch(state, "tv", 1396), { watched: true });
		assert.deepEqual(
			titleWatch(state, "tv", 1396, { ...seasonEpisodes, "3": 8 }),
			{ watched: false, share: 20 / 28 },
		);
	});

	it("does not measure by counts that miss the season", () => {
		const state = empty();
		applyProgress(state, { ...watch(3, 1), seasonEpisodes: undefined }, 1);
		state.titles["tv:1396"].seasonEpisodes = seasonEpisodes;
		assert.deepEqual(titleWatch(state, "tv", 1396), { watched: false });
	});
});

describe("show history", () => {
	const ep = (season: number, episode: number) => ({ season, episode });
	const counts = { "1": 8, "2": 8 };
	const seen = (season: number, episode: number) => ({
		...show,
		episode: ep(season, episode),
		seasonEpisodes: counts,
		position: 0,
		duration: 0,
		watched: true,
	});

	it("goes back to the episode before one marked unwatched", () => {
		const state = empty();
		applyProgress(state, seen(1, 2), 1);
		applyProgress(state, seen(1, 3), 2);
		clearProgress(state, "tv", 1396, ep(1, 3));
		assert.deepEqual(continueEpisode(state, 1396), ep(1, 3));
		clearProgress(state, "tv", 1396, ep(1, 2));
		assert.equal(state.titles["tv:1396"], undefined);
	});

	it("goes back to the latest episode played, the furthest on a tie", () => {
		const state = empty();
		applyProgress(state, seen(1, 8), 1);
		applyProgress(state, seen(1, 5), 1);
		applyProgress(state, seen(2, 1), 2);
		clearProgress(state, "tv", 1396, ep(2, 1));
		assert.deepEqual(state.titles["tv:1396"].last, ep(1, 8));
		assert.deepEqual(continueEpisode(state, 1396), ep(2, 1));
	});

	it("moves a show back to an earlier episode marked by hand", () => {
		const state = empty();
		for (const episode of [1, 2, 3, 4])
			applyProgress(state, seen(1, episode), episode);
		applyProgress(state, seen(2, 1), 5);
		clearProgress(state, "tv", 1396, ep(2, 1));
		applyProgress(state, { ...seen(1, 2), byHand: true }, 6);
		assert.deepEqual(continueEpisode(state, 1396), ep(1, 3));
	});

	it("stays on the regular episode while a special is watched", () => {
		const state = empty();
		applyProgress(state, seen(1, 3), 1);
		applyProgress(state, seen(0, 1), 2);
		assert.deepEqual(continueEpisode(state, 1396), ep(1, 4));
	});

	it("brings a caught-up show back to the row once more airs", () => {
		const state = empty();
		applyProgress(state, seen(2, 8), 1);
		assert.deepEqual(caughtUpShows(state), [1396]);
		assert.deepEqual(continueWatching(state), []);
		const [item] = continueWatching(state, { 1396: { ...counts, "2": 9 } });
		assert.deepEqual(item.episode, ep(2, 9));
	});

	it("continues with a new season once it airs, never an unaired one", () => {
		const state = empty();
		applyProgress(state, seen(2, 8), 1);
		assert.deepEqual(continueWatching(state), []);
		assert.deepEqual(
			continueEpisode(state, 1396, { ...counts, "3": 2 }),
			ep(3, 1),
		);
	});

	it("moves a show to an episode marked by hand, not onto the row", () => {
		const state = empty();
		applyProgress(
			state,
			{
				...show,
				episode: ep(2, 5),
				seasonEpisodes: counts,
				position: 600,
				duration: 3000,
			},
			1,
		);
		state.titles["tv:1396"].hidden = true;
		applyProgress(state, { ...seen(1, 2), byHand: true }, 2);
		assert.deepEqual(state.titles["tv:1396"].last, ep(1, 2));
		assert.equal(state.titles["tv:1396"].hidden, true);
		assert.deepEqual(continueEpisode(state, 1396), ep(1, 3));
		applyProgress(state, { ...seen(2, 6), byHand: true }, 3);
		assert.deepEqual(continueEpisode(state, 1396), ep(2, 7));
	});

	it("keeps a video watched while it is played again", () => {
		const state = empty();
		applyProgress(state, seen(1, 1), 1);
		applyProgress(
			state,
			{ ...show, episode: ep(1, 1), position: 600, duration: 3000 },
			2,
		);
		assert.equal(state.entries["tv:1396:1:1"].watched, true);
		assert.equal(resumePosition(state.entries["tv:1396:1:1"]), 600);
		assert.deepEqual(continueEpisode(state, 1396), ep(1, 1));
	});

	it("marks every aired episode of a show watched", () => {
		const state = empty();
		markShowWatched(state, { id: 1396, seasonEpisodes: { "1": 2, "2": 1 } }, 5);
		assert.deepEqual(Object.keys(state.entries).sort(), [
			"tv:1396:1:1",
			"tv:1396:1:2",
			"tv:1396:2:1",
		]);
		assert.deepEqual(titleWatch(state, "tv", 1396), { watched: true });
		assert.deepEqual(continueWatching(state), []);
	});

	it("dates the episodes it marks, keeping those watched before", () => {
		const state = empty();
		applyProgress(
			state,
			{ ...show, episode: ep(1, 1), position: 3000, duration: 3000 },
			1,
		);
		markShowWatched(state, { id: 1396, seasonEpisodes: { "1": 2 } }, 5);
		assert.equal(state.entries["tv:1396:1:1"].watchedAt, 1);
		assert.equal(state.entries["tv:1396:1:2"].watchedAt, 5);
	});

	it("keeps a show further on when its counts lag behind", () => {
		const state = empty();
		applyProgress(
			state,
			{ ...show, episode: ep(3, 2), position: 600, duration: 3000 },
			1,
		);
		markShowWatched(state, { id: 1396, seasonEpisodes: { "1": 2, "2": 2 } }, 2);
		assert.deepEqual(continueEpisode(state, 1396), ep(3, 2));
	});

	it("goes back to the finale once it is marked unwatched", () => {
		const state = empty();
		markShowWatched(state, { id: 1396, seasonEpisodes: { "1": 3, "2": 3 } }, 5);
		clearProgress(state, "tv", 1396, ep(2, 3));
		assert.deepEqual(continueEpisode(state, 1396), ep(2, 3));
	});

	it("rejects marking more episodes than any show has", () => {
		assert.equal(
			parseShowInput({ id: 1, seasonEpisodes: { "1": 6000 } }),
			undefined,
		);
	});

	it("clears every episode of a show, and a movie, at once", () => {
		const state = empty();
		applyProgress(state, seen(1, 1), 1);
		applyProgress(state, seen(1, 2), 2);
		applyProgress(
			state,
			{ ...movie, position: 0, duration: 0, watched: true },
			3,
		);
		clearProgress(state, "tv", 1396);
		clearProgress(state, "movie", 603);
		assert.deepEqual(state, empty());
	});

	it("counts aired regular episodes", () => {
		const seasons = [
			{ season_number: 0, episode_count: 40 },
			{ season_number: 1, episode_count: 8 },
			{ season_number: 2, episode_count: 8 },
			{ season_number: 3, episode_count: 8 },
		];
		assert.deepEqual(
			regularSeasonEpisodes({
				seasons,
				last_episode_to_air: { season_number: 2, episode_number: 6 },
			}),
			{ "1": 8, "2": 6 },
		);
		// A special aired last is no limit; nothing aired yet counts nothing.
		assert.deepEqual(
			regularSeasonEpisodes({
				seasons,
				last_episode_to_air: { season_number: 0, episode_number: 41 },
			}),
			{ "1": 8, "2": 8, "3": 8 },
		);
		assert.equal(
			regularSeasonEpisodes({ seasons, last_episode_to_air: null }),
			undefined,
		);
	});
});

describe("parseProgressInput", () => {
	const valid = { ...movie, position: 10, duration: 100 };

	it("accepts well-formed progress", () => {
		assert.deepEqual(parseProgressInput(valid), {
			...valid,
			episode: undefined,
			seasonEpisodes: undefined,
			byHand: false,
			watched: false,
			stream: undefined,
			playing: false,
		});
	});

	it("rejects anything malformed", () => {
		for (const bad of [
			null,
			"x",
			{ ...valid, type: "book" },
			{ ...valid, id: -1 },
			{ ...valid, position: Number.NaN },
			{ ...show, position: 1, duration: 2 },
		])
			assert.equal(parseProgressInput(bad), undefined);
	});
});

describe("cleanProfileName", () => {
	it("trims, collapses spaces and limits the length", () => {
		assert.equal(cleanProfileName("  Anna   B "), "Anna B");
		assert.equal(cleanProfileName("x".repeat(60))?.length, 40);
		assert.equal(cleanProfileName("   "), undefined);
		assert.equal(cleanProfileName(5), undefined);
	});
});

describe("parseStream", () => {
	const video =
		"http://192.168.1.5:3000/api/file/abc%2Bdef?s=0123456789abcdef&f=2";

	it("keeps a server stream without its host or subtitles", () => {
		const saved = parseStream({
			name: "1080p",
			description: "Show.S01E02.1080p",
			url: video,
			infoHash: "dropped",
			subtitles: [
				{
					id: "5",
					url: "http://192.168.1.5:3000/api/file/abc%2Bdef?s=0123456789abcdef&f=5",
					lang: "Show.S01E02.en.srt",
					format: "srt",
				},
				{
					id: "opensubtitles-9",
					url: "http://192.168.1.5:3000/api/subtitles/9",
					lang: "en",
				},
				{ id: "x", url: "https://elsewhere.test/a.srt", lang: "en" },
			],
			behaviorHints: { bingeGroup: "Show.S01.1080p", filename: "a.mkv" },
		});
		assert.deepEqual(saved, {
			name: "1080p",
			description: "Show.S01E02.1080p",
			url: "/api/file/abc%2Bdef?s=0123456789abcdef&f=2",
			behaviorHints: {
				bingeGroup: "Show.S01.1080p",
				filename: "a.mkv",
				videoSize: undefined,
			},
		});
		assert.ok(saved);
		assert.equal("subtitles" in saved, false);
		assert.deepEqual(parseStream(saved), saved);
	});

	it("rejects streams this server does not play", () => {
		assert.equal(
			parseStream({ name: "x", url: "https://x.test/v.mkv" }),
			undefined,
		);
		assert.equal(parseStream({ name: "x" }), undefined);
		assert.equal(parseStream("x"), undefined);
	});
});
