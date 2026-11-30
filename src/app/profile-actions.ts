"use server";

import { getRuntimeConfig, saveProfileLanguage } from "@/lib/config/runtime";
import { parseLanguage } from "@/lib/i18n";
import {
	changeWatchState,
	createProfile,
	deleteProfile,
	getProfile,
	getWatchState,
	listProfiles,
	updateProfile,
} from "@/lib/profiles/storage";
import {
	applyProgress,
	cleanProfileName,
	clearProgress,
	hideTitle,
	isProfileColor,
	isProfileId,
	markShowWatched as markShowWatchedIn,
	parseEpisode,
	parseProgressInput,
	parseShowInput,
	positiveInteger,
	type WatchState,
	type WatchType,
} from "@/lib/profiles/watch";
import { applyRuntimeTorrentConfig } from "@/lib/torrent/configuration";
import {
	cancelTraktLogin as cancelTraktLoginFor,
	checkTraktLogin as checkTraktLoginFor,
	disconnectTrakt as disconnectTraktFor,
	scrobbleProgress,
	startTraktLogin as startTraktLoginFor,
	traktStatus,
} from "@/lib/trakt/api";
import { markChange, showMarkChange } from "@/lib/trakt/changes";
import {
	queueHistoryChange,
	syncTraktHistory,
	traktHas,
} from "@/lib/trakt/sync";

function requireProfile(id: unknown) {
	if (!isProfileId(id) || !getProfile(id)) throw new Error("Unknown profile.");
	return id;
}

/** Sets the interface language of a profile. */
export async function setProfileLanguage(id: unknown, language: unknown) {
	saveProfileLanguage(requireProfile(id), parseLanguage(language));
}

export async function getProfiles() {
	return listProfiles();
}

export async function addProfile(name: unknown, color?: unknown) {
	const cleanName = cleanProfileName(name);
	if (!cleanName) throw new Error("A profile needs a name.");
	return createProfile(cleanName, isProfileColor(color) ? color : undefined);
}

export async function editProfile(id: unknown, name: unknown, color?: unknown) {
	const profileId = requireProfile(id);
	return updateProfile(profileId, {
		name: cleanProfileName(name),
		color: isProfileColor(color) ? color : undefined,
	});
}

export async function removeProfile(id: unknown) {
	const profileId = requireProfile(id);
	const removed = deleteProfile(profileId);
	// Its tracker logins may no longer be seeded for.
	await applyRuntimeTorrentConfig(getRuntimeConfig().config);
	return removed;
}

export async function getProfileWatchState(id: unknown): Promise<WatchState> {
	if (!isProfileId(id) || !getProfile(id)) return { titles: {}, entries: {} };
	// Waited out in full: the page shows meanwhile.
	await syncTraktHistory(id);
	return getWatchState(id);
}

/** Records the position of a movie or episode, or marks it watched. */
export async function saveProgress(id: unknown, progress: unknown) {
	const profileId = requireProfile(id);
	const input = parseProgressInput(progress);
	if (!input) throw new Error("Invalid progress.");
	const now = Date.now();
	// Before it changes: a hand mark of what was watched adds no play.
	const mark =
		input.byHand && input.watched
			? markChange(
					getWatchState(profileId),
					input.type,
					input.id,
					input.episode,
					now,
					traktHas(profileId),
				)
			: undefined;
	changeWatchState(profileId, (state) => applyProgress(state, input, now));
	if (mark) queueHistoryChange(profileId, mark);
	// Not waited for: the player need not hear back from Trakt.
	void scrobbleProgress(profileId, input);
}

/** Whether the profile is logged in to Trakt, and as whom. */
export async function getTraktStatus(id: unknown) {
	return traktStatus(requireProfile(id));
}

/** Starts a Trakt login for the profile: a code to enter on Trakt. */
export async function startTraktLogin(id: unknown) {
	return startTraktLoginFor(requireProfile(id));
}

/** Whether the code was entered yet; the login is saved once it was. */
export async function checkTraktLogin(id: unknown) {
	const profileId = requireProfile(id);
	const result = await checkTraktLoginFor(profileId);
	// The history is brought in behind the login, which shows at once: the
	// watch state asked for next waits for it.
	if (result === "connected") void syncTraktHistory(profileId, true);
	return result;
}

export async function cancelTraktLogin(id: unknown) {
	cancelTraktLoginFor(requireProfile(id));
}

/** Logs the profile out of Trakt. Its watch history stays. */
export async function disconnectTrakt(id: unknown) {
	await disconnectTraktFor(requireProfile(id));
}

/** A movie or show of the watch history, or an error. */
function requireTitle(
	type: unknown,
	titleId: unknown,
): { type: WatchType; titleId: number } {
	if ((type !== "movie" && type !== "tv") || !positiveInteger(titleId))
		throw new Error("Invalid title.");
	return { type, titleId };
}

/** Marks a movie or episode as not watched; a show without an episode, all of it. */
export async function clearWatched(
	id: unknown,
	type: unknown,
	titleId: unknown,
	episode?: unknown,
) {
	const profileId = requireProfile(id);
	const title = requireTitle(type, titleId);
	const ref =
		title.type === "tv" && episode !== undefined
			? parseEpisode(episode)
			: undefined;
	if (title.type === "tv" && episode !== undefined && !ref)
		throw new Error("Invalid episode.");
	changeWatchState(profileId, (state) =>
		clearProgress(state, title.type, title.titleId, ref),
	);
	queueHistoryChange(profileId, {
		kind: "remove",
		type: title.type,
		id: title.titleId,
		episode: ref,
	});
}

/** Marks every aired regular episode of a show as watched. */
export async function markShowWatched(id: unknown, show: unknown) {
	const profileId = requireProfile(id);
	const input = parseShowInput(show);
	if (!input) throw new Error("Invalid show.");
	const now = Date.now();
	const mark = showMarkChange(
		getWatchState(profileId),
		input,
		now,
		traktHas(profileId),
	);
	changeWatchState(profileId, (state) => markShowWatchedIn(state, input, now));
	if (mark) queueHistoryChange(profileId, mark);
}

/** Takes a title off "Continue watching" until it is played again. */
export async function hideFromContinueWatching(
	id: unknown,
	type: unknown,
	titleId: unknown,
) {
	const profileId = requireProfile(id);
	const title = requireTitle(type, titleId);
	changeWatchState(profileId, (state) =>
		hideTitle(state, title.type, title.titleId),
	);
}
