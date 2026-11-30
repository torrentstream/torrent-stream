import { logger } from "@/lib/logging/logger";
import {
	getTraktLogin,
	saveTraktLogin,
	type TraktLogin,
} from "@/lib/profiles/storage";
import type { ProgressInput } from "@/lib/profiles/watch";
import { ScrobbleFilter, scrobbleFor } from "./scrobble";

// Each profile logs in to Trakt on its own, with the device code flow: the
// server can be reached at any address, which a redirect back would need to
// know in advance. Tokens stay on the server.

const api = "https://api.trakt.tv";
// Logins, tokens and logouts go to the sign-in host.
const auth = "https://auth.trakt.tv";

// The app's own Trakt API app, which every profile logs in with. A public
// app: logging in by device code needs no client secret.
const TRAKT_CLIENT_ID = "miIQ3F94mgy23hiXwpNDiVFL__atlsKB5NYluboetXE";

interface TraktApp {
	clientId: string;
}

/** The Trakt API app, unless this build has none. */
function traktApp(): TraktApp | undefined {
	return TRAKT_CLIENT_ID ? { clientId: TRAKT_CLIENT_ID } : undefined;
}

function send(app: TraktApp, path: string, body?: object, token?: string) {
	const host = path.startsWith("/oauth/") ? auth : api;
	return fetch(`${host}${path}`, {
		method: body ? "POST" : "GET",
		headers: {
			"Content-Type": "application/json",
			"User-Agent": "torrent-stream/1.0",
			"trakt-api-version": "2",
			"trakt-api-key": app.clientId,
			...(token ? { Authorization: `Bearer ${token}` } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
		cache: "no-store",
		signal: AbortSignal.timeout(10000),
	});
}

interface TokenResponse {
	access_token: string;
	refresh_token: string;
	expires_in: number;
	created_at: number;
}

const loginFrom = (token: TokenResponse, username: string): TraktLogin => ({
	username,
	accessToken: token.access_token,
	refreshToken: token.refresh_token,
	expiresAt: (token.created_at + token.expires_in) * 1000,
});

export interface TraktStatus {
	/** This build has a Trakt API app to log in with. */
	configured: boolean;
	/** The Trakt user the profile is logged in as. */
	username?: string;
	/** Trakt no longer takes the login: log in again. */
	expired?: boolean;
}

export function traktStatus(profileId: string): TraktStatus {
	const login = getTraktLogin(profileId);
	return {
		configured: Boolean(traktApp()),
		username: login?.username,
		expired: login?.expired,
	};
}

// Logins waiting for the user to enter their code on Trakt.
interface PendingLogin {
	deviceCode: string;
	expiresAt: number;
	/** Seconds Trakt wants between checks. */
	interval: number;
	nextCheck: number;
}

declare global {
	var pendingTraktLogins: Map<string, PendingLogin> | undefined;
	var traktRefreshes: Map<string, Promise<string | undefined>> | undefined;
	var traktScrobbles: ScrobbleFilter | undefined;
}
global.pendingTraktLogins ??= new Map();
global.traktRefreshes ??= new Map();
global.traktScrobbles ??= new ScrobbleFilter();
const pending = global.pendingTraktLogins;
const refreshes = global.traktRefreshes;
const scrobbles = global.traktScrobbles;

function requireApp() {
	const app = traktApp();
	if (!app) throw new Error("Trakt is not set up in this build.");
	return app;
}

export interface DeviceCode {
	/** What the user enters at `verificationUrl`. */
	userCode: string;
	verificationUrl: string;
	/** Seconds until the code runs out. */
	expiresIn: number;
	/** Seconds to wait between checks. */
	interval: number;
}

/** Starts a login: a code for the user to enter on Trakt. */
export async function startTraktLogin(profileId: string): Promise<DeviceCode> {
	const app = requireApp();
	const response = await send(app, "/oauth/device/code", {
		client_id: app.clientId,
	});
	if (!response.ok) {
		logger.warn({ status: response.status }, "Trakt did not give a login code");
		throw new Error("Trakt is not available. Try again later.");
	}
	const code = (await response.json()) as {
		device_code: string;
		user_code: string;
		verification_url: string;
		expires_in: number;
		interval: number;
	};
	const now = Date.now();
	pending.set(profileId, {
		deviceCode: code.device_code,
		expiresAt: now + code.expires_in * 1000,
		interval: code.interval,
		nextCheck: now + code.interval * 1000,
	});
	return {
		userCode: code.user_code,
		verificationUrl: code.verification_url,
		expiresIn: code.expires_in,
		interval: code.interval,
	};
}

export type LoginCheck = "pending" | "connected" | "expired" | "denied";

/** Whether the user has entered the code yet; saves the login once they have. */
export async function checkTraktLogin(profileId: string): Promise<LoginCheck> {
	const login = pending.get(profileId);
	const now = Date.now();
	if (!login || now >= login.expiresAt) {
		pending.delete(profileId);
		return "expired";
	}
	// Checked more often than Trakt allows, it answers "slow down".
	if (now < login.nextCheck) return "pending";
	login.nextCheck = now + login.interval * 1000;
	const app = requireApp();
	const response = await send(app, "/oauth/device/token", {
		code: login.deviceCode,
		client_id: app.clientId,
	});
	if (response.status === 400) return "pending";
	if (response.status === 429) {
		login.interval += 1;
		return "pending";
	}
	if (response.status === 418) {
		pending.delete(profileId);
		return "denied";
	}
	if (!response.ok) {
		pending.delete(profileId);
		if ([404, 409, 410].includes(response.status)) return "expired";
		logger.warn({ status: response.status }, "Trakt login failed");
		throw new Error("Trakt is not available. Try again later.");
	}
	const token = (await response.json()) as TokenResponse;
	const user = await send(
		app,
		"/users/settings",
		undefined,
		token.access_token,
	);
	const username = user.ok
		? ((await user.json()) as { user?: { username?: string } }).user?.username
		: undefined;
	pending.delete(profileId);
	saveTraktLogin(profileId, loginFrom(token, username ?? "Trakt"));
	scrobbles.forget(profileId);
	return "connected";
}

export function cancelTraktLogin(profileId: string) {
	pending.delete(profileId);
}

/** Logs the profile out of Trakt; its watch history stays as it is. */
export async function disconnectTrakt(profileId: string) {
	pending.delete(profileId);
	const login = getTraktLogin(profileId);
	saveTraktLogin(profileId, undefined);
	scrobbles.forget(profileId);
	const app = traktApp();
	if (!login || login.expired || !app) return;
	// Out here already; Trakt forgetting the token too is a courtesy.
	await send(app, "/oauth/revoke", {
		token: login.accessToken,
		client_id: app.clientId,
	}).catch((error) => logger.debug(error, "Could not revoke Trakt token"));
}

/** A new access token for the login; marks it expired when Trakt refuses. */
async function refresh(profileId: string, app: TraktApp, login: TraktLogin) {
	const response = await send(app, "/oauth/token", {
		refresh_token: login.refreshToken,
		client_id: app.clientId,
		grant_type: "refresh_token",
	});
	if (response.status === 400 || response.status === 401) {
		logger.warn(`Trakt login of profile ${profileId} expired`);
		saveTraktLogin(profileId, { ...login, expired: true });
		return undefined;
	}
	if (!response.ok)
		throw new Error(`Trakt token refresh failed: ${response.status}`);
	const token = (await response.json()) as TokenResponse;
	saveTraktLogin(profileId, loginFrom(token, login.username));
	return token.access_token;
}

/** Refreshes at most once at a time per profile. */
function refreshOnce(profileId: string, app: TraktApp, login: TraktLogin) {
	let running = refreshes.get(profileId);
	if (!running) {
		running = refresh(profileId, app, login).finally(() =>
			refreshes.delete(profileId),
		);
		refreshes.set(profileId, running);
	}
	return running;
}

/** Refreshed this long before it runs out. */
const refreshMargin = 5 * 60 * 1000;

/** Sends a request as the profile's Trakt user; undefined without a login. */
async function authorized(profileId: string, path: string, body?: object) {
	const app = traktApp();
	const login = getTraktLogin(profileId);
	if (!app || !login || login.expired) return undefined;
	const token =
		login.expiresAt - refreshMargin > Date.now()
			? login.accessToken
			: await refreshOnce(profileId, app, login);
	if (!token) return undefined;
	const response = await send(app, path, body, token);
	if (response.status !== 401) return response;
	// Revoked or run out early: one more try with a new token. Refresh tokens
	// work once, so with the one saved last.
	const latest = getTraktLogin(profileId);
	if (!latest || latest.expired) return undefined;
	const renewed = await refreshOnce(profileId, app, latest);
	return renewed ? send(app, path, body, renewed) : undefined;
}

/** Tells Trakt about playback, when the profile is logged in. Never throws. */
export async function scrobbleProgress(
	profileId: string,
	input: ProgressInput,
) {
	const scrobble = scrobbleFor(input);
	const login = getTraktLogin(profileId);
	if (!scrobble || !login || login.expired || !traktApp()) return;
	if (!scrobbles.take(profileId, scrobble, Date.now())) return;
	try {
		const response = await authorized(
			profileId,
			`/scrobble/${scrobble.action}`,
			scrobble.body,
		);
		// 409: Trakt has just recorded this play already.
		if (!response || response.ok || response.status === 409) return;
		// Sent again with the next report, unless Trakt will refuse it again.
		if (response.status >= 500 || response.status === 429)
			scrobbles.forget(profileId);
		logger.warn(
			{ status: response.status, key: scrobble.key },
			`Trakt scrobble ${scrobble.action} failed`,
		);
	} catch (error) {
		scrobbles.forget(profileId);
		logger.warn(error, `Trakt scrobble ${scrobble.action} failed`);
	}
}
