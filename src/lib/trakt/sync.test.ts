import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, beforeEach, describe, it } from "node:test";

// Profiles are kept in files, so the modules load once the tests have a
// folder of their own. Trakt is a stand-in `fetch`.
process.env.CONFIG_PATH = mkdtempSync(join(tmpdir(), "trakt-sync-test-"));
let storage: typeof import("../profiles/storage");
let sync: typeof import("./sync");
before(async () => {
	storage = await import("../profiles/storage");
	sync = await import("./sync");
});

type Route = (url: URL, init?: RequestInit) => Response | undefined;
let route: Route;
let calls: string[];
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
	const url = new URL(input);
	calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
	return route(url, init) ?? new Response("{}", { status: 404 });
}) as typeof fetch;

/** A page of one of Trakt's lists, or any other answer. */
const json = (body: unknown, status = 200, count?: number) =>
	new Response(JSON.stringify(body), {
		status,
		headers: Array.isArray(body)
			? {
					"x-pagination-item-count": String(count ?? body.length),
					"x-pagination-page-count": "1",
				}
			: {},
	});

const watchedMovie = (id: number, at = "2026-11-01T12:00:00.000Z") => ({
	last_watched_at: at,
	movie: { ids: { tmdb: id } },
});

/** A Trakt with these watched movies, last changed at `moviesAt`. */
function trakt(movies: unknown[], moviesAt: string, count?: number): Route {
	return (url) => {
		switch (url.pathname) {
			case "/sync/last_activities":
				return json({
					movies: { watched_at: moviesAt, paused_at: "p" },
					episodes: { watched_at: "e", paused_at: "q" },
				});
			case "/sync/watched/movies":
				return json(movies, 200, count);
			case "/sync/history/episodes":
			case "/sync/playback":
				return json([]);
		}
	};
}

function loggedIn() {
	const { id } = storage.createProfile("Trakt");
	storage.saveTraktLogin(id, {
		username: "someone",
		accessToken: "access",
		refreshToken: "refresh",
		expiresAt: Date.now() + 24 * 60 * 60 * 1000,
	});
	return id;
}

beforeEach(() => {
	calls = [];
	route = () => undefined;
	// Each sync may ask Trakt at once.
	global.traktProcessState?.nextSyncs.clear();
});

describe("Trakt history sync", () => {
	it("brings in Trakt's history and remembers what it had", async () => {
		const id = loggedIn();
		route = trakt([watchedMovie(603)], "a");
		await sync.syncTraktHistory(id);
		assert.equal(storage.getWatchState(id).entries["movie:603"].watched, true);
		assert.deepEqual(storage.getTraktLogin(id)?.lists?.movies?.keys, [
			"movie:603",
		]);
	});

	it("reads only the lists that changed on Trakt", async () => {
		const id = loggedIn();
		route = trakt([watchedMovie(603)], "a");
		await sync.syncTraktHistory(id);
		global.traktProcessState?.nextSyncs.clear();
		calls = [];
		await sync.syncTraktHistory(id);
		assert.deepEqual(calls, ["GET /sync/last_activities"]);
	});

	it("follows what was deleted on Trakt", async () => {
		const id = loggedIn();
		route = trakt([watchedMovie(603), watchedMovie(604)], "a");
		await sync.syncTraktHistory(id);
		global.traktProcessState?.nextSyncs.clear();
		route = trakt([watchedMovie(604)], "b");
		await sync.syncTraktHistory(id);
		const { entries } = storage.getWatchState(id);
		assert.equal(entries["movie:603"], undefined);
		assert.equal(entries["movie:604"].watched, true);
	});

	it("takes a list that changed while it was read as not read", async () => {
		const id = loggedIn();
		route = trakt([watchedMovie(603), watchedMovie(604)], "a");
		await sync.syncTraktHistory(id);
		global.traktProcessState?.nextSyncs.clear();
		// One item shifted off the pages read: Trakt still counts two.
		route = trakt([watchedMovie(604)], "b", 2);
		await sync.syncTraktHistory(id);
		assert.equal(storage.getWatchState(id).entries["movie:603"].watched, true);
		assert.equal(storage.getTraktLogin(id)?.lists?.movies?.activity, "a");
	});

	it("leaves what it read alone when a hand change came in meanwhile", async () => {
		const id = loggedIn();
		const reading = trakt([watchedMovie(605)], "a");
		route = (url, init) => {
			if (url.pathname === "/sync/watched/movies")
				sync.queueHistoryChange(id, { kind: "remove", type: "movie", id: 9 });
			if (url.pathname === "/sync/history/remove") return json({});
			return reading(url, init);
		};
		await sync.syncTraktHistory(id);
		assert.equal(storage.getWatchState(id).entries["movie:605"], undefined);
		assert.equal(storage.getTraktLogin(id)?.lists, undefined);
	});

	it("leaves a Trakt that failed alone for a while", async () => {
		const id = loggedIn();
		route = () => json({}, 503);
		await sync.syncTraktHistory(id);
		calls = [];
		await sync.syncTraktHistory(id);
		assert.deepEqual(calls, []);
	});
});

describe("Trakt history changes", () => {
	it("keep a change Trakt could not take, and send it later", async () => {
		const id = loggedIn();
		route = (url) =>
			url.pathname === "/sync/history" ? json({}, 503) : undefined;
		sync.queueHistoryChange(id, {
			kind: "add",
			type: "movie",
			id: 603,
			watchedAt: Date.now(),
		});
		// A sync sends what is queued first.
		await sync.syncTraktHistory(id);
		assert.equal(storage.getTraktLogin(id)?.pending?.length, 1);
		global.traktProcessState?.nextSyncs.clear();
		route = (url, init) =>
			url.pathname === "/sync/history"
				? json({}, 201)
				: trakt([], "a")(url, init);
		await sync.syncTraktHistory(id);
		assert.deepEqual(storage.getTraktLogin(id)?.pending, []);
	});

	it("are not queued without a login", () => {
		const { id } = storage.createProfile("Local");
		sync.queueHistoryChange(id, { kind: "remove", type: "movie", id: 603 });
		assert.equal(storage.getTraktLogin(id), undefined);
		assert.deepEqual(calls, []);
	});
});
