"use client";

import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import useSWR, { mutate } from "swr";
import {
	clearWatched,
	getProfiles,
	getProfileWatchState,
	hideFromContinueWatching,
	markShowWatched as markShowWatchedAction,
	saveProgress as saveProgressAction,
	setProfileLanguage,
} from "@/app/profile-actions";
import { useLanguage } from "@/components/language-provider";
import { profileCookie } from "@/lib/profiles/profile-cookie";
import {
	applyProgress,
	clearProgress,
	type EpisodeRef,
	hideTitle,
	markShowWatched,
	type Profile,
	type ProgressInput,
	parseProgressInput,
	parseShowInput,
	type ShowInput,
	type WatchState,
	type WatchType,
} from "@/lib/profiles/watch";

// The profiles and their watch state live on the server; each browser only
// remembers which profile it is, in a cookie the server renders with.
const emptyState: WatchState = { titles: {}, entries: {} };
export const watchKey = (id: string) => ["watch-state", id];

interface ProfileContextValue {
	profiles: Profile[];
	/** The profile this browser uses; undefined while it has to pick one. */
	profile: Profile | undefined;
	chooseProfile: (id: string) => void;
	refreshProfiles: () => Promise<unknown>;
	pickerOpen: boolean;
	/** The picker cannot be dismissed until a profile is chosen. */
	pickerRequired: boolean;
	setPickerOpen: (open: boolean) => void;
	watch: WatchState;
	/** Days back "Continue watching" reaches; 0 for no limit. */
	continueWatchingDays: number;
	/** Watched titles are left out of browsing. */
	hideWatched: boolean;
	saveProgress: (input: ProgressInput) => Promise<void>;
	clearWatched: (type: WatchType, id: number, episode?: EpisodeRef) => void;
	hideTitle: (type: WatchType, id: number) => void;
	/** Marks every aired regular episode of a show as watched. */
	markShowWatched: (show: ShowInput) => void;
}

const ProfileContext = createContext<ProfileContextValue | null>(null);

/** Loads the page again for another profile, from its top. */
function reloadAtTop() {
	window.history.scrollRestoration = "manual";
	window.scrollTo(0, 0);
	window.location.reload();
}

/** Remembers the profile for this browser, and for the server to render. */
function saveProfileCookie(id: string) {
	// biome-ignore lint/suspicious/noDocumentCookie: A plain id, and the Cookie Store API is not in every browser yet.
	document.cookie = `${profileCookie}=${id}; path=/; max-age=31536000; samesite=lax`;
}

/**
 * The profiles and the watch state of this browser's one. The server renders
 * with what it read for the profile in the cookie (`initial…`), so progress
 * shows from the first paint.
 */
export function ProfileProvider({
	initialProfiles,
	initialProfileId,
	initialWatch,
	continueWatchingDays,
	hideWatched,
	traktPending,
	children,
}: {
	initialProfiles: Profile[];
	initialProfileId?: string;
	initialWatch?: WatchState;
	continueWatchingDays: number;
	hideWatched: boolean;
	/** A Trakt sync was still going when the server rendered the page. */
	traktPending: boolean;
	children: React.ReactNode;
}) {
	// Sent with the page, so not asked for again until the window is focused.
	const { data: profiles = initialProfiles, mutate: refreshProfiles } = useSWR(
		"profiles",
		getProfiles,
		{ fallbackData: initialProfiles, revalidateOnMount: false },
	);
	const [pickerOpen, setPickerOpen] = useState(false);

	// The one this browser picked, fixed for the page: another loads the page
	// again. Until one is picked (or added, on a fresh install), it is asked.
	const profile = profiles.find(
		(candidate) => candidate.id === initialProfileId,
	);
	const pickerRequired = !profile;
	const profileId = profile?.id;

	// The page is loaded again for the profile: what it shows (streams found,
	// language) follows its settings.
	// A language chosen before picking becomes the picked profile's.
	const { picked: pickedLanguage } = useLanguage();
	const chooseProfile = useCallback(
		async (id: string) => {
			setPickerOpen(false);
			saveProfileCookie(id);
			if (pickedLanguage) await setProfileLanguage(id, pickedLanguage);
			if (id !== initialProfileId) reloadAtTop();
		},
		[initialProfileId, pickedLanguage],
	);

	// Sent with the page, for its profile.
	const { data: watchData } = useSWR(
		profile ? watchKey(profile.id) : null,
		([, id]: [string, string]) => getProfileWatchState(id),
		{ fallbackData: initialWatch, revalidateOnMount: false },
	);
	const watch = watchData ?? emptyState;

	// A Trakt sync slower than the page went on without it: what it brings
	// in is asked for once, as the request waits for it.
	useEffect(() => {
		if (profileId && traktPending) void mutate(watchKey(profileId));
	}, [profileId, traktPending]);

	// Changes show at once on the profile they are for, once its state is
	// there; the server applies the same change.
	const change = useCallback(
		(
			id: string,
			apply: (state: WatchState) => void,
			send: () => Promise<unknown>,
		) => {
			const key = watchKey(id);
			// What is on screen, which may be what the server sent with the page.
			void mutate(
				key,
				(current = watchData ?? emptyState) => {
					const next = structuredClone(current);
					apply(next);
					return next;
				},
				{ revalidate: false },
			);
			return send().catch(() => {
				// The profile may be gone, deleted elsewhere.
				void mutate(key);
				void refreshProfiles();
			});
		},
		[refreshProfiles, watchData],
	);

	const value = useMemo<ProfileContextValue>(
		() => ({
			profiles,
			profile,
			chooseProfile,
			refreshProfiles,
			pickerOpen: pickerOpen || pickerRequired,
			pickerRequired,
			setPickerOpen,
			watch,
			continueWatchingDays,
			hideWatched,
			// Applied as the server applies it, after the same checks.
			saveProgress: async (progress) => {
				const input = parseProgressInput(progress);
				if (!profileId || !input) return;
				await change(
					profileId,
					(state) => applyProgress(state, input, Date.now()),
					() => saveProgressAction(profileId, input),
				);
			},
			clearWatched: (type, id, episode) => {
				if (!profileId) return;
				void change(
					profileId,
					(state) => clearProgress(state, type, id, episode),
					() => clearWatched(profileId, type, id, episode),
				);
			},
			markShowWatched: (show) => {
				const input = parseShowInput(show);
				if (!profileId || !input) return;
				void change(
					profileId,
					(state) => markShowWatched(state, input, Date.now()),
					() => markShowWatchedAction(profileId, input),
				);
			},
			hideTitle: (type, id) => {
				if (!profileId) return;
				void change(
					profileId,
					(state) => hideTitle(state, type, id),
					() => hideFromContinueWatching(profileId, type, id),
				);
			},
		}),
		[
			profiles,
			profile,
			profileId,
			chooseProfile,
			refreshProfiles,
			pickerOpen,
			pickerRequired,
			watch,
			continueWatchingDays,
			hideWatched,
			change,
		],
	);

	return (
		<ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>
	);
}

export function useProfiles() {
	const context = useContext(ProfileContext);
	if (!context) throw new Error("useProfiles needs a <ProfileProvider />");
	return context;
}
