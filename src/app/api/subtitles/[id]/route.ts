import { type NextRequest, NextResponse } from "next/server";
import { withProfile } from "@/lib/config/runtime";
import {
	downloadOpenSubtitle,
	subtitleErrorMessage,
} from "@/lib/media/opensubtitles";
import { getProfile } from "@/lib/profiles/storage";

export async function GET(
	request: NextRequest,
	context: RouteContext<"/api/subtitles/[id]">,
) {
	const { id } = await context.params;
	if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
		return NextResponse.json(
			{ error: "Invalid subtitle ID." },
			{ status: 400 },
		);
	try {
		// With the account of the profile that found it.
		const profile = request.nextUrl.searchParams.get("profile") ?? undefined;
		const subtitle = await withProfile(
			profile && getProfile(profile) ? profile : undefined,
			() => downloadOpenSubtitle(Number(id)),
		);
		return new Response(subtitle, {
			headers: {
				"Content-Type": "application/x-subrip; charset=utf-8",
				"Cache-Control": "private, max-age=86400",
			},
		});
	} catch (error) {
		return NextResponse.json(
			{ error: subtitleErrorMessage(error) },
			{ status: 502 },
		);
	}
}
