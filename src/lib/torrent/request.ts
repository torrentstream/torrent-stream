export interface TorrentRequest {
	uri: string;
	provider?: string;
	/** The tracker account it was found with, for trackers with a login. */
	account?: string;
	/** The tracker it was found on, as the provider named it. */
	tracker?: string;
}

export function serializeTorrentRequest(request: TorrentRequest) {
	return JSON.stringify(request);
}

export function parseTorrentRequest(value: string): TorrentRequest {
	try {
		const parsed = JSON.parse(value) as Partial<TorrentRequest>;
		if (
			typeof parsed === "object" &&
			parsed !== null &&
			typeof parsed.uri === "string"
		) {
			return {
				uri: parsed.uri,
				provider:
					typeof parsed.provider === "string" ? parsed.provider : undefined,
				account:
					typeof parsed.account === "string" ? parsed.account : undefined,
				tracker:
					typeof parsed.tracker === "string" ? parsed.tracker : undefined,
			};
		}
	} catch {
		// Stream URLs created before provider support contain the URI directly.
	}

	return { uri: value };
}
