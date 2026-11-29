import { cookies } from "next/headers";
import { getRuntimeConfig, withProfile } from "@/lib/config/runtime";
import { profileCookie } from "./profile-cookie";
import { getProfile } from "./storage";

/**
 * The profile of the browser making the request: the one in its cookie. A
 * browser that has not picked one yet has none.
 */
export async function requestProfileId() {
	const chosen = (await cookies()).get(profileCookie)?.value;
	return chosen && getProfile(chosen) ? chosen : undefined;
}

/** Runs `run` with the settings of the request's profile in effect. */
export async function withRequestProfile<T>(run: () => Promise<T>) {
	return withProfile(await requestProfileId(), run);
}

/** The settings in effect for the request's profile. */
export async function requestConfig() {
	return getRuntimeConfig(await requestProfileId()).config;
}
