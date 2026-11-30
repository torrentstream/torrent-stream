import { logger } from "@/lib/logging/logger";
import { fillSeasonEpisodes } from "@/lib/media/show-episodes";
import {
	changeWatchState,
	getTraktLogin,
	saveTraktLogin,
	type TraktList,
} from "@/lib/profiles/storage";
import { authorized, readTrakt } from "./api";
import {
	type HistoryChange,
	historyRequest,
	type OnTrakt,
	removesPlayback,
} from "./changes";
import {
	followTraktRemovals,
	mergeTraktHistory,
	parseEpisodeHistory,
	parsePlayback,
	parseWatchedMovies,
	record,
	type TraktItem,
	type TraktRemoval,
	traktKeys,
} from "./history";
import { traktState } from "./state";

// Trakt's watch history, brought into each profile's: on every page load,
// when Trakt's lists changed. Hand changes made here go the other way,
// queued until Trakt takes them.

const { syncs, nextSyncs, handChanges, sending } = traktState;

/** Trakt is not asked for news again within this. */
const recheckInterval = 10 * 1000;
/** Nor, after it could not be reached, within this. */
const failureBackoff = 5 * 60 * 1000;
/** Trakt's largest page. */
const pageLimit = 250;

type ListName = "movies" | "episodes" | "paused";

/**
 * Every page of a list, or undefined when one cannot be read: Trakt pages
 * its lists, by 100 unless asked for more. A list that changed while it was
 * read counts as not read: its items shift between pages, and one skipped
 * would look deleted.
 */
async function readAllPages(profileId: string, path: string) {
	const items: unknown[] = [];
	const separator = path.includes("?") ? "&" : "?";
	let total: number | undefined;
	for (let page = 1; ; page++) {
		const read = await readTrakt(
			profileId,
			`${path}${separator}page=${page}&limit=${pageLimit}`,
		);
		if (!read || !Array.isArray(read.value)) return undefined;
		items.push(...read.value);
		const { headers } = read.response;
		total ??= Number(headers.get("x-pagination-item-count"));
		const pages = Number(headers.get("x-pagination-page-count"));
		if (page < pages && read.value.length) continue;
		if (Number.isFinite(total) && items.length !== total) {
			logger.warn(`Trakt ${path} changed while it was read`);
			return undefined;
		}
		return items;
	}
}

/**
 * When each list last changed on Trakt, from `/sync/last_activities`, or
 * undefined when it cannot be read. A time Trakt leaves out counts as empty,
 * which still changes once it appears.
 */
async function listActivities(
	profileId: string,
): Promise<Record<ListName, string> | undefined> {
	const read = await readTrakt(profileId, "/sync/last_activities");
	if (!read) return undefined;
	const movies = record(record(read.value).movies);
	const episodes = record(record(read.value).episodes);
	const time = (value: unknown) => (typeof value === "string" ? value : "");
	return {
		movies: time(movies.watched_at),
		episodes: time(episodes.watched_at),
		paused: `${time(movies.paused_at)} ${time(episodes.paused_at)}`,
	};
}

async function sync(profileId: string, force: boolean) {
	const now = Date.now();
	if (!getTraktLogin(profileId)) return;
	if (!force && now < (nextSyncs.get(profileId) ?? 0)) return;
	// As for a failure, until it gets through.
	nextSyncs.set(profileId, now + failureBackoff);
	// Hand changes first: read before them, Trakt's history would undo them.
	if (!(await sendHistoryChanges(profileId))) return;
	const login = getTraktLogin(profileId);
	if (!login || login.expired) return;
	const changesBefore = handChanges.get(profileId) ?? 0;
	const latest = await listActivities(profileId);
	if (!latest) return;
	const lists: Partial<Record<ListName, TraktList>> = { ...login.lists };
	const removed: { watched: TraktRemoval[]; paused: TraktRemoval[] } = {
		watched: [],
		paused: [],
	};
	let readAny = false;
	const failed = new Set<ListName>();
	/**
	 * Reads a list that changed on Trakt (or has no starting point yet, so
	 * that what is deleted from now on is followed); what is gone since the
	 * last read was deleted on Trakt, or, if paused, finished.
	 */
	const read = async <T extends TraktItem>(
		list: ListName,
		path: string,
		parse: (value: unknown) => T[],
	) => {
		const before = lists[list];
		if (!force && before?.activity === latest[list]) return [];
		const value = await readAllPages(profileId, path);
		if (value === undefined) {
			failed.add(list);
			return [];
		}
		const items = parse(value);
		const keys = traktKeys(items);
		if (before) {
			const kept = new Set(keys);
			for (const key of before.keys)
				if (!kept.has(key))
					removed[list === "paused" ? "paused" : "watched"].push({
						key,
						since: before.at,
					});
		}
		lists[list] = { activity: latest[list], at: now, keys };
		readAny = true;
		return items;
	};
	const movies = await read(
		"movies",
		"/sync/watched/movies",
		parseWatchedMovies,
	);
	const episodes = await read(
		"episodes",
		"/sync/history/episodes",
		parseEpisodeHistory,
	);
	// Left for next time unless what Trakt has as watched is known: a paused
	// one that left for it was finished, not deleted.
	const paused =
		failed.has("movies") || failed.has("episodes")
			? []
			: await read("paused", "/sync/playback?extended=full", parsePlayback);
	// A hand change made while reading may be undone by what was read: read
	// again next time, once Trakt has it.
	if ((handChanges.get(profileId) ?? 0) !== changesBefore) {
		nextSyncs.delete(profileId);
		return;
	}
	const stillWatched = new Set([
		...(lists.movies?.keys ?? []),
		...(lists.episodes?.keys ?? []),
	]);
	changeWatchState(profileId, (state) => {
		mergeTraktHistory(state, { watched: [...movies, ...episodes], paused });
		followTraktRemovals(state, removed, stillWatched);
	});
	await fillSeasonEpisodes(profileId, now);
	nextSyncs.set(profileId, now + recheckInterval);
	const current = getTraktLogin(profileId);
	// Written only when a list was read: most checks find nothing new. Not
	// when logged out meanwhile.
	if (readAny && current && !current.expired)
		saveTraktLogin(profileId, { ...current, lists });
}

/**
 * Brings Trakt's watch history into the profile's, when it changed on Trakt
 * since the last time; `force` reads all of it. Never throws.
 */
export function syncTraktHistory(profileId: string, force = false) {
	let running = syncs.get(profileId);
	if (!running) {
		running = sync(profileId, force)
			.catch((error) => logger.warn(error, "Trakt history sync failed"))
			.finally(() => syncs.delete(profileId));
		syncs.set(profileId, running);
	}
	return running;
}

/**
 * Syncs, waiting at most `wait` milliseconds for it: a page is not held up
 * by a slow Trakt, which finishes in the background. Whether it finished.
 */
export function syncTraktHistoryBriefly(profileId: string, wait: number) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([
		syncTraktHistory(profileId).then(() => true),
		new Promise<boolean>((resolve) => {
			timer = setTimeout(() => resolve(false), wait);
		}),
	]).finally(() => clearTimeout(timer));
}

/**
 * Queues a hand change to the history for Trakt, when the profile is logged
 * in, and sends it. Never throws.
 */
export function queueHistoryChange(profileId: string, change: HistoryChange) {
	const login = getTraktLogin(profileId);
	if (!login || login.expired) return;
	try {
		saveTraktLogin(profileId, {
			...login,
			pending: [...(login.pending ?? []), change],
		});
	} catch (error) {
		logger.warn(error, "Could not queue a Trakt history change");
		return;
	}
	handChanges.set(profileId, (handChanges.get(profileId) ?? 0) + 1);
	void sendHistoryChanges(profileId);
}

/** Takes the oldest queued change off the queue, as saved now. */
function dropOldestChange(profileId: string) {
	const login = getTraktLogin(profileId);
	if (login?.pending?.length)
		saveTraktLogin(profileId, { ...login, pending: login.pending.slice(1) });
}

/** Removes Trakt's paused position of what a change removes. */
async function removePlayback(profileId: string, change: HistoryChange) {
	const response = await authorized(profileId, "/sync/playback");
	if (!response?.ok) return response;
	const items = (await response.json()) as { id?: unknown }[];
	for (const item of items) {
		if (!removesPlayback(change, item) || typeof item.id !== "number") continue;
		const removed = await authorized(
			profileId,
			`/sync/playback/${item.id}`,
			undefined,
			"DELETE",
		);
		if (!removed || (!removed.ok && removed.status !== 404)) return removed;
	}
	return response;
}

/**
 * Whether Trakt answered for good: took it, or refused it in a way that
 * trying again does not fix.
 */
function settled(response: Response | undefined) {
	if (!response) return false;
	const { ok, status } = response;
	return ok || (status >= 400 && status < 500 && status !== 429);
}

async function sendQueued(profileId: string) {
	for (;;) {
		const change = getTraktLogin(profileId)?.pending?.[0];
		if (!change) return true;
		const { path, body } = historyRequest(change);
		let response = await authorized(profileId, path, body);
		// Its paused position would bring it back with the next sync.
		if (response?.ok && change.kind === "remove")
			response = await removePlayback(profileId, change);
		if (!settled(response)) {
			if (response)
				logger.warn(
					{ status: response.status },
					`Trakt ${path} failed, trying again later`,
				);
			return false;
		}
		if (!response?.ok)
			logger.warn({ status: response?.status }, `Trakt refused ${path}`);
		dropOldestChange(profileId);
	}
}

/**
 * Sends the queued hand changes, in order, one round at a time per profile.
 * Whether none is left. Never throws.
 */
function sendHistoryChanges(profileId: string) {
	let running = sending.get(profileId);
	if (!running) {
		running = sendQueued(profileId)
			.catch((error) => {
				logger.warn(error, "Trakt history change failed, trying again later");
				return false;
			})
			.finally(() => sending.delete(profileId));
		sending.set(profileId, running);
	}
	return running;
}

/**
 * What Trakt has as watched, as last read for the profile: undefined for a
 * movie or episode whose list was not read yet.
 */
export function traktHas(profileId: string): OnTrakt {
	const lists = getTraktLogin(profileId)?.lists;
	const movies = lists?.movies && new Set(lists.movies.keys);
	const episodes = lists?.episodes && new Set(lists.episodes.keys);
	return (key) => (key.startsWith("movie:") ? movies : episodes)?.has(key);
}
