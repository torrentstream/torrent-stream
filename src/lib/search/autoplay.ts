import { TorrentFormat } from "@/lib/media/format";

/** Steps of the "Auto-play quality" setting, lowest first. */
export const autoplayQualities = ["sd", "720p", "1080p", "4k"] as const;
export type AutoplayQuality = (typeof autoplayQualities)[number];

export const autoplayQualityLabels: Record<AutoplayQuality, string> = {
	sd: "SD",
	"720p": "720p",
	"1080p": "1080p",
	"4k": "4K",
};

/** Index of a stream's resolution in `autoplayQualities`. */
function resolutionLevel(formats: TorrentFormat[]) {
	if (
		formats.includes(TorrentFormat["4K"]) ||
		formats.includes(TorrentFormat.UHDBluRay)
	)
		return 3;
	if (formats.includes(TorrentFormat["1080p"])) return 2;
	if (formats.includes(TorrentFormat["720p"])) return 1;
	return 0;
}

// Never started without asking.
const unwatchable = [
	TorrentFormat.Cam,
	TorrentFormat.Screener,
	TorrentFormat["3D"],
	TorrentFormat.Unknown,
];

export interface AutoplayCandidate {
	formats: TorrentFormat[];
	language: string;
}

/**
 * The stream to start without asking, as an index into `candidates` (best
 * first, in the configured sort order): in the first search language that has
 * one, the highest resolution up to `maxQuality`, leaving out HDR or remuxes
 * unless allowed. Undefined when none fits.
 */
export function pickAutoplay(
	candidates: AutoplayCandidate[],
	{
		languages,
		maxQuality,
		allowHdr = true,
		allowRemux = true,
	}: {
		languages: string[];
		maxQuality: AutoplayQuality;
		allowHdr?: boolean;
		allowRemux?: boolean;
	},
) {
	const max = autoplayQualities.indexOf(maxQuality);
	const excluded = [
		...unwatchable,
		...(allowHdr ? [] : [TorrentFormat.HDR, TorrentFormat.DolbyVision]),
		...(allowRemux ? [] : [TorrentFormat.Remux]),
	];
	const allowed = candidates
		.map((candidate, index) => ({
			index,
			level: resolutionLevel(candidate.formats),
			language: languages.indexOf(candidate.language),
			usable: !candidate.formats.some((format) => excluded.includes(format)),
		}))
		.filter(({ level, usable }) => usable && level <= max);
	if (!allowed.length) return undefined;
	const language = Math.min(...allowed.map((item) => item.language));
	const inLanguage = allowed.filter((item) => item.language === language);
	const level = Math.max(...inLanguage.map((item) => item.level));
	return inLanguage.find((item) => item.level === level)?.index;
}
