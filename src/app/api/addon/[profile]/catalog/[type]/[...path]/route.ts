import { type NextRequest, NextResponse } from "next/server";
import { getRuntimeConfig } from "@/lib/config/runtime";
import { fetchCatalog, isAddonType, parseCatalogPath } from "@/lib/media/addon";
import { releaseCutoffDate } from "@/lib/media/catalog";
import { DEFAULT_TMDB_API_KEY } from "@/lib/media/tmdb";
import { getProfile, getWatchState } from "@/lib/profiles/storage";
import { titleWatch } from "@/lib/profiles/watch";

/**
 * The titles of a catalog: "popular.json", or with its filters and how many
 * titles the app has already, "popular/genre=Drama&skip=20.json". In the
 * language of the profile in the link.
 */
export async function GET(
	request: NextRequest,
	context: RouteContext<"/api/addon/[profile]/catalog/[type]/[...path]">,
) {
	const { profile, type } = await context.params;
	if (!getProfile(profile))
		return NextResponse.json({ error: "Unknown profile." }, { status: 404 });
	if (!isAddonType(type))
		return NextResponse.json({ error: "Invalid type." }, { status: 400 });
	// Read from the address as it came: filter values may hold "&" or "/".
	const marker = `/catalog/${type}/`;
	const { pathname } = request.nextUrl;
	const path = parseCatalogPath(
		pathname.slice(pathname.indexOf(marker) + marker.length),
	);
	if (!path)
		return NextResponse.json(
			{ error: "Invalid catalog request." },
			{ status: 400 },
		);
	const { config } = getRuntimeConfig(profile);
	const watch = config.hideWatched ? getWatchState(profile) : undefined;
	try {
		const metas = await fetchCatalog(
			type,
			path,
			config.language,
			config.tmdbApiKey || DEFAULT_TMDB_API_KEY,
			releaseCutoffDate(),
			watch && ((kind, id) => titleWatch(watch, kind, id).watched),
		);
		return NextResponse.json({ metas });
	} catch {
		return NextResponse.json(
			{ error: "Could not reach the movie catalog. Try again." },
			{ status: 502 },
		);
	}
}
