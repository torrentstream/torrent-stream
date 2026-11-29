import type { StremioStream } from "@/lib/search/stremio";

// The stream description's last line is "<flag> <language> ⚙️ <tracker>".
function streamLanguage(stream: StremioStream) {
	const line = stream.description?.split("\n").at(-1) ?? "";
	return /^\S+\s+(.+?)\s+⚙️/u.exec(line)?.[1];
}

/**
 * The stream to continue a show with, from the next episode's streams (best
 * first): the same release if it has the episode, otherwise the best stream of
 * the same quality and language. Undefined when none fits, for the automatic
 * choice to decide.
 */
export function pickNextStream(
	candidates: StremioStream[],
	current: StremioStream,
) {
	const playable = candidates.filter((stream) => stream.url);
	const release = current.behaviorHints?.bingeGroup;
	return (
		(release &&
			playable.find(
				(stream) => stream.behaviorHints?.bingeGroup === release,
			)) ||
		playable.find(
			(stream) =>
				stream.name === current.name &&
				streamLanguage(stream) === streamLanguage(current),
		)
	);
}
