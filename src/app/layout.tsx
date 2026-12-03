import type { Metadata, Viewport } from "next";
import { getTorrentCount } from "@/app/actions";
import { LanguageProvider } from "@/components/language-provider";
import { NavigationBar } from "@/components/navigation-bar";
import { ProfileDialog } from "@/components/profiles/profile-dialog";
import { ProfileProvider } from "@/components/profiles/profile-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { getRuntimeConfig } from "@/lib/config/runtime";
import { requestProfileId } from "@/lib/profiles/request";
import { getWatchState, listProfiles } from "@/lib/profiles/storage";
import { syncTraktHistoryBriefly } from "@/lib/trakt/sync";
import "./globals.css";

export const metadata: Metadata = {
	title: "torrent-stream.",
	description: "Browse movies and series and stream your torrents.",
	applicationName: "torrent-stream.",
	appleWebApp: {
		capable: true,
		title: "torrent-stream.",
		statusBarStyle: "default",
	},
	icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
	width: "device-width",
	initialScale: 1,
	themeColor: "#171717",
};

export default async function RootLayout({
	children,
}: {
	children: React.ReactNode;
}) {
	// The browser's profile, its language and progress, from the start. A
	// fresh install has none: the first is added in the profile picker.
	const profiles = listProfiles();
	const profileId = await requestProfileId();
	const { language, continueWatchingDays, hideWatched } =
		getRuntimeConfig(profileId).config;
	// Trakt's news first, unless it is slow to answer.
	// The browser asks again for what a slow one brings in.
	const traktPending =
		profileId !== undefined &&
		!(await syncTraktHistoryBriefly(profileId, 1500));
	const watch = profileId ? getWatchState(profileId) : undefined;
	return (
		<html lang={language} suppressHydrationWarning>
			<body>
				<ThemeProvider attribute="class" defaultTheme="dark">
					<div className="min-h-screen flex flex-col overflow-x-clip">
						<LanguageProvider language={language}>
							<ProfileProvider
								initialProfiles={profiles}
								initialProfileId={profileId}
								initialWatch={watch}
								continueWatchingDays={continueWatchingDays}
								hideWatched={hideWatched}
								traktPending={traktPending}
							>
								<NavigationBar initialTorrentCount={await getTorrentCount()} />
								<main className="mx-auto w-full flex-1 container p-4 sm:p-6">
									{children}
								</main>
								<ProfileDialog />
							</ProfileProvider>
						</LanguageProvider>
					</div>
				</ThemeProvider>
			</body>
		</html>
	);
}
