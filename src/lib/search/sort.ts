import type { SearchSortCriterion } from "@/lib/config/schema";
import type { Resolution } from "@/lib/media/format";

/** Orders streams by each criterion in turn, the next one breaking ties. */
export function streamComparator(
	sortPriority: readonly SearchSortCriterion[],
	languages: readonly string[],
	providerOrder: readonly string[],
) {
	const languagePriority = new Map(
		languages.map((language, index) => [language, index]),
	);
	const providerPriority = new Map(
		providerOrder.map((provider, index) => [provider, index]),
	);
	return (a: SortableStream, b: SortableStream) => {
		for (const criterion of sortPriority) {
			let difference = 0;
			if (criterion === "resolution") {
				difference = b.resolution - a.resolution;
			} else if (criterion === "quality" && a.score !== b.score) {
				difference = b.score - a.score;
			} else if (criterion === "provider") {
				difference =
					(providerPriority.get(a.provider) ?? providerOrder.length) -
					(providerPriority.get(b.provider) ?? providerOrder.length);
			} else if (criterion === "language") {
				difference =
					(languagePriority.get(a.language) ?? languages.length) -
					(languagePriority.get(b.language) ?? languages.length);
			} else if (criterion === "seeds") {
				difference = b.seeds - a.seeds;
			}
			if (difference !== 0 && !Number.isNaN(difference)) return difference;
		}
		return 0;
	};
}

type SortableStream = {
	resolution: Resolution;
	score: number;
	provider: string;
	language: string;
	seeds: number;
};
