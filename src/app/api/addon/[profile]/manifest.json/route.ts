import { type NextRequest, NextResponse } from "next/server";
import { getProfile } from "@/lib/profiles/storage";

/**
 * The Stremio add-on of a profile: its link carries the profile, so the
 * streams it finds follow that profile's settings.
 */
export async function GET(
	_request: NextRequest,
	context: RouteContext<"/api/addon/[profile]/manifest.json">,
) {
	const { profile } = await context.params;
	const found = getProfile(profile);
	if (!found)
		return NextResponse.json({ error: "Unknown profile." }, { status: 404 });
	return NextResponse.json({
		id: `community.torrent-stream.${profile}`,
		version: "2.0.0",
		name: `Torrent Stream (${found.name})`,
		description:
			"This addon enables Stremio to stream movies and shows from torrents",
		//"icon": "URL to 256x256 monochrome png icon",
		//"background": "URL to 1024x786 png/jpg background",
		types: ["movie", "series"],
		resources: ["stream"],
		catalogs: [],
		idPrefixes: ["tt"],
	});
}
