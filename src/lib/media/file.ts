import mime from "mime";

export function isVideoFile(name: string) {
	return mime.getType(name)?.startsWith("video") || false;
}

export function isSubtitleFile(name: string) {
	return [".srt", ".sub", ".vtt", ".smi", ".ssa", ".ass"].some((ext) =>
		name.toLowerCase().endsWith(ext),
	);
}

export function getStreamingMimeType(name: string) {
	const mimeType = mime.getType(name);
	return mimeType?.startsWith("video")
		? "video/mp4"
		: mimeType || "application/unknown";
}

const units = ["B", "KB", "MB", "GB", "TB", "PB"] as const;

export function getReadableSize(
	size: number,
	minUnit: (typeof units)[number] = "KB",
) {
	if (!(size > 0)) return "0 B";
	const largest = units.length - 1;
	let unit = Math.min(
		largest,
		Math.max(
			units.indexOf(minUnit),
			Math.floor(Math.log(size) / Math.log(1024)),
		),
	);
	// What rounds up to 1024 of a unit reads as 1 of the next.
	if (unit < largest && Number((size / 1024 ** unit).toFixed(2)) >= 1024)
		unit++;
	return `${formatMax2Decimals(size / 1024 ** unit)} ${units[unit]}`;
}

/** Rounded down, so that only what is complete reads 100%. */
export function getReadableProgress(progress: number) {
	const percent = Math.min(Math.max(progress || 0, 0), 1) * 100;
	// The margin undoes what multiplying a share by 100 can lose (0.57).
	return `${formatMax2Decimals(Math.floor(percent * 100 + 1e-9) / 100)}%`;
}

/** To 10 KB/s, and to 1 KB/s below that so a slow transfer still shows. */
export function roundSpeed(bytesPerSecond: number) {
	if (!(bytesPerSecond > 0)) return 0;
	const resolution = bytesPerSecond < 10 * 1024 ? 1024 : 10 * 1024;
	return Math.round(bytesPerSecond / resolution) * resolution;
}

export function getReadableSpeed(bytesPerSecond: number) {
	const roundedSpeed = roundSpeed(bytesPerSecond);
	if (roundedSpeed < 1024 ** 2) {
		return `${roundedSpeed / 1024} KB/s`;
	}
	return `${getReadableSize(roundedSpeed)}/s`;
}

function formatMax2Decimals(value: number) {
	return value.toFixed(2).replace(/\.?0+$/, "");
}
