import makeFetchCookie from "fetch-cookie";

export type SessionCredentials = {
	username: string;
	password: string;
};

type AuthenticatedSessionOptions = {
	name: string;
	origin: string;
	loginUrl: string;
	requestTimeout: () => number;
	createLoginBody: (credentials: SessionCredentials) => BodyInit;
	isLoginSuccessful: (response: Response, redirectUrl?: URL) => boolean;
	isLoginRedirect: (redirectUrl?: URL) => boolean;
};

/**
 * A tracker's logged-in sessions, one per account (each with its own
 * cookies), shared by every profile that uses the account.
 */
export class AuthenticatedSession {
	private accounts = new Map<string, AccountSession>();

	constructor(private options: AuthenticatedSessionOptions) {}

	fetch(url: string, credentials: SessionCredentials) {
		const key = JSON.stringify([credentials.username, credentials.password]);
		let session = this.accounts.get(key);
		if (!session) {
			session = new AccountSession(this.options, { ...credentials });
			this.accounts.set(key, session);
		}
		return session.fetch(url);
	}
}

/** One login's session, logging in again when the tracker drops it. */
class AccountSession {
	private client = makeFetchCookie(fetch);
	private authenticated = false;
	private generation = 0;
	private loginPromise?: Promise<void>;

	constructor(
		private options: AuthenticatedSessionOptions,
		private credentials: SessionCredentials,
	) {}

	async fetch(url: string) {
		for (let attempt = 0; attempt < 2; attempt++) {
			await this.login();

			const generation = this.generation;
			const response = await this.request(url);
			const redirectUrl = this.getRedirectUrl(response);
			if (!this.options.isLoginRedirect(redirectUrl)) return response;

			this.invalidate(generation);
		}

		throw new Error(`${this.options.name} session was rejected after login`);
	}

	private async login() {
		if (this.authenticated) return;
		if (this.loginPromise) return this.loginPromise;

		const generation = this.generation;
		const loginPromise = (async () => {
			const response = await this.request(this.options.loginUrl, {
				method: "POST",
				body: this.options.createLoginBody(this.credentials),
			});
			const redirectUrl = this.getRedirectUrl(response);

			if (!this.options.isLoginSuccessful(response, redirectUrl)) {
				throw new Error(
					`${this.options.name} login rejected (${response.status})`,
				);
			}

			if (generation === this.generation) this.authenticated = true;
		})();

		this.loginPromise = loginPromise;
		try {
			await loginPromise;
		} finally {
			if (this.loginPromise === loginPromise) this.loginPromise = undefined;
		}
	}

	private request(url: string, init?: RequestInit) {
		return this.client(url, {
			...init,
			redirect: "manual",
			signal: AbortSignal.timeout(this.options.requestTimeout()),
		});
	}

	private invalidate(generation: number) {
		if (generation !== this.generation) return;
		this.authenticated = false;
		this.generation++;
	}

	private getRedirectUrl(response: Response) {
		if (response.status !== 302) return undefined;
		const location = response.headers.get("location");
		if (!location) return undefined;

		try {
			return new URL(location, this.options.origin);
		} catch {
			return undefined;
		}
	}
}
