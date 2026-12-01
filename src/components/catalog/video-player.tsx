"use client";

import { MoviElement } from "movi-player/element/slim";
import { MoviPlayer } from "movi-player/react/slim";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import useSWR from "swr";
import { getPlaybackStats } from "@/app/actions";
import { useLanguage } from "@/components/language-provider";
import type { StremioStream } from "@/lib/search/stremio";
import {
	labelSubtitleBadges,
	patchPlayerChrome,
	setTitleStats,
	subtitleTrackFormat,
	subtitleTrackLang,
	useEdgeToEdgeFullscreen,
	useScreenWakeLock,
} from "./movi-patches";
import {
	formatPlaybackTime,
	queueEpisodes,
	showResumePrompt,
} from "./player-overlays";

/** The episodes before and after the one playing, by their titles. */
export interface Episodes {
	previous?: string;
	next?: string;
	/** Moves to the previous (-1) or next (1) episode. */
	go: (step: -1 | 1) => void;
}

type PlayerProps = {
	stream: StremioStream;
	title: string;
	onClose: () => void;
	/** Saved position to offer resuming from, in seconds. */
	resumeAt?: number;
	/** Resume from `resumeAt` without asking, as "Continue watching" does. */
	autoResume?: boolean;
	/**
	 * Called every few seconds while playing, on pause, at the end and on
	 * close; `playing` while it goes on playing.
	 */
	onProgress?: (
		position: number,
		duration: number,
		ended: boolean,
		playing: boolean,
	) => void;
	episodes?: Episodes;
	/** Offered when the stream cannot be loaded: the list to pick another. */
	onChooseStream?: () => void;
	/** Its subtitles are still being looked up; it plays once they are. */
	subtitlesPending?: boolean;
};

// Seconds between progress reports while playing.
const progressInterval = 10;

export default function VideoPlayer(props: PlayerProps) {
	const { t } = useLanguage();
	const [ready, setReady] = useState(false);
	const [error, setError] = useState("");
	const [attempt, setAttempt] = useState(0);
	const uri = props.stream.url?.split("/api/file/")[1]?.split("?")[0];
	const fileIndex = props.stream.url
		? Number(
				new URL(props.stream.url, "http://localhost").searchParams.get("f"),
			)
		: 0;
	const { data: stats } = useSWR(
		uri ? ["playback-stats", uri, fileIndex] : null,
		([, id, index]) => getPlaybackStats(decodeURIComponent(id), index),
		{ refreshInterval: 2000, revalidateOnFocus: false },
	);
	const status = stats
		? t(
				stats.downloaded === null
					? "↓ {download}/s · ↑ {upload}/s · {peers} peers"
					: "↓ {download}/s · ↑ {upload}/s · {peers} peers · {downloaded} downloaded",
				{
					download: stats.download,
					upload: stats.upload,
					peers: stats.peers,
					downloaded: stats.downloaded ?? "",
				},
			)
		: t("Connecting to peers…");
	// biome-ignore lint/correctness/useExhaustiveDependencies: Retry starts a new preparation attempt.
	useEffect(() => {
		const streamUrl = props.stream.url;
		if (!streamUrl) return;
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 300_000);
		setError("");
		const prepare = async () => {
			const url = new URL(streamUrl, window.location.href);
			url.searchParams.set("prepare", "1");
			// Warm the header and end-of-file index before Movi starts its fixed read timer.
			for (const range of ["bytes=0-2097151", "bytes=-262144"]) {
				const response = await fetch(url, {
					headers: { Range: range },
					signal: controller.signal,
				});
				if (!response.ok) throw new Error("Stream unavailable");
				await response.arrayBuffer();
			}
		};
		let active = true;
		prepare()
			.then(() => {
				if (active) setReady(true);
			})
			.catch(() => {
				if (active)
					// Kept untranslated; rendering translates it.
					setError(
						controller.signal.aborted
							? "The stream did not become ready within five minutes."
							: "Could not load torrent data. Try again or choose another stream.",
					);
			})
			.finally(() => clearTimeout(timeout));
		return () => {
			active = false;
			clearTimeout(timeout);
			controller.abort();
		};
	}, [props.stream.url, attempt]);
	return (
		<Playback
			{...props}
			status={status}
			ready={ready}
			error={error}
			onRetry={() => setAttempt((value) => value + 1)}
		/>
	);
}

function Playback({
	stream,
	title,
	onClose,
	resumeAt,
	autoResume,
	onProgress,
	episodes,
	onChooseStream,
	subtitlesPending,
	status,
	ready,
	error,
	onRetry,
}: PlayerProps & {
	status: string;
	ready: boolean;
	error: string;
	onRetry: () => void;
}) {
	const { t } = useLanguage();
	const playerRef = useRef<MoviElement>(null);
	// Where playback starts; undefined while the viewer decides whether to resume.
	const initialStart = resumeAt ? (autoResume ? resumeAt : undefined) : 0;
	const [start, setStart] = useState<number | undefined>(initialStart);
	// Shown as preparing until the picture plays (see below).
	const [loaded, setLoaded] = useState(false);
	// The player reads subtitles with its source, so it waits for them.
	const playing = ready && start !== undefined && !subtitlesPending;
	const asking = ready && start === undefined;
	useEdgeToEdgeFullscreen(playerRef);
	useScreenWakeLock(playerRef);
	// Again with each title: the player redraws its title bar for it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: Set again with each title.
	useEffect(() => {
		if (playerRef.current) setTitleStats(playerRef.current, status);
	}, [status, title]);
	useEffect(() => {
		const player = playerRef.current;
		if (!player) return;
		return labelSubtitleBadges(player, stream.subtitles || [], t);
	}, [stream.subtitles, t]);
	useEffect(() => {
		const player = playerRef.current;
		if (!player) return;
		player.addEventListener("back", onClose);
		const unpatch = patchPlayerChrome(player, {
			onClose,
			backLabel: t("Back"),
		});
		return () => {
			player.removeEventListener("back", onClose);
			unpatch();
		};
	}, [onClose, t]);
	useEffect(() => {
		const player = playerRef.current;
		if (!player || !asking || !resumeAt) return;
		return showResumePrompt(player, {
			text: t("Resume from {time}?"),
			time: formatPlaybackTime(resumeAt),
			resumeLabel: t("Resume"),
			restartLabel: t("Start over"),
			onResume: () => setStart(resumeAt),
			onRestart: () => setStart(0),
		});
	}, [asking, resumeAt, t]);
	// The stream and its subtitles go in together: the player reads subtitles
	// with its source, and the same player waits while the stream is found.
	const url = playing ? stream.url : undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: Set once per stream; its subtitles come with it.
	useEffect(() => {
		const player = playerRef.current;
		if (!player || !url) return;
		player.source({
			video: { src: url },
			subtitles: (stream.subtitles ?? []).flatMap((subtitle) => {
				const format = subtitleTrackFormat(subtitle);
				// The player cannot parse other formats (.ass, .sub, ...).
				return format
					? [
							{
								src: subtitle.url,
								lang: subtitleTrackLang(subtitle),
								label: subtitle.label || subtitle.lang,
								format,
							},
						]
					: [];
			}),
		});
	}, [url]);
	// Shown as preparing, title and loader, until the picture plays: time
	// moving on after any seek to a resume point (the data loads before it,
	// and time updates during and right after it). Or until it fails.
	useEffect(() => {
		const player = playerRef.current;
		if (!player) return;
		let from: number | undefined;
		const onTime = () => {
			if (player.seeking) return;
			if (from === undefined) from = player.currentTime;
			else if (player.currentTime > from) setLoaded(true);
		};
		const onError = () => setLoaded(true);
		player.addEventListener("timeupdate", onTime);
		player.addEventListener("errordisplay", onError);
		return () => {
			player.removeEventListener("timeupdate", onTime);
			player.removeEventListener("errordisplay", onError);
		};
	}, []);
	// Toggled on the element: the player keeps classes of its own there (the
	// queue's buttons show by one), which setting the whole list would drop.
	const preparing = !(playing && loaded);
	useLayoutEffect(() => {
		const classes = playerRef.current?.classList;
		classes?.toggle("torrent-preparing", preparing);
		classes?.toggle("torrent-prepare-error", Boolean(error));
		classes?.toggle("torrent-awaiting-choice", asking);
	}, [preparing, error, asking]);
	useProgressReports(playerRef, playing ? onProgress : undefined);
	useEpisodeButtons(playerRef, playing ? episodes : undefined, title);
	return (
		<div className="relative h-full w-full bg-black">
			<MoviPlayer
				ref={playerRef}
				className="app-player"
				showtitle
				titlemode="both back"
				startat={start || undefined}
				title={title}
				controls
				autoplay
				playsinline
				fastseek
				sw="auto"
				theme="dark"
				wasmurl={`/api/player/wasm?v=${MoviElement.version}`}
				style={{
					display: "block",
					width: "100%",
					height: "100%",
					overflow: "clip",
				}}
			/>
			{!ready && (
				<output className="sr-only">
					{error ? t(error) : t("Waiting for torrent data")}
				</output>
			)}
			{error && (
				<div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center text-white pointer-events-none">
					<h2 className="text-xl font-semibold">
						{t("Could not prepare the stream")}
					</h2>
					<p className="text-sm text-white/60">{t(error)}</p>
					<button
						type="button"
						className="pointer-events-auto rounded-lg bg-white/15 px-5 py-2.5 hover:bg-white/25"
						onClick={onRetry}
					>
						{t("Try again")}
					</button>
					{onChooseStream && (
						<button
							type="button"
							className="pointer-events-auto rounded-lg bg-white/15 px-5 py-2.5 hover:bg-white/25"
							onClick={onChooseStream}
						>
							{t("Choose another stream")}
						</button>
					)}
					<button
						type="button"
						className="pointer-events-auto rounded-lg bg-white/15 px-5 py-2.5 hover:bg-white/25"
						onClick={onClose}
					>
						{t("Back")}
					</button>
				</div>
			)}
		</div>
	);
}

/** Reports the position while playing, on pause, at the end and on close. */
function useProgressReports(
	playerRef: React.RefObject<MoviElement | null>,
	onProgress: PlayerProps["onProgress"],
) {
	// The latest reporter, without restarting the listeners for it.
	const callback = useRef(onProgress);
	if (onProgress) callback.current = onProgress;
	const active = Boolean(onProgress);
	useEffect(() => {
		const player = playerRef.current;
		if (!player || !active) return;
		let lastReport = 0;
		// Kept as it plays: a closed player reads 0 by the time it is cleaned up.
		let position = 0;
		let duration = 0;
		let ended = false;
		let reported: string | undefined;
		const report = (playing: boolean) => {
			if (!(duration > 0)) return;
			const at = ended ? duration : position;
			// A player left open has nothing new to say when it pauses again or
			// closes, and must not undo what was watched elsewhere since.
			const said = `${at}:${playing}`;
			if (said === reported) return;
			reported = said;
			lastReport = Date.now();
			callback.current?.(at, duration, ended, playing);
		};
		const onTimeUpdate = () => {
			position = player.currentTime;
			duration = player.duration;
			if (Date.now() - lastReport >= progressInterval * 1000)
				report(!player.paused);
		};
		const onPause = () => {
			if (!player.ended) report(false);
		};
		const onEnded = () => {
			ended = true;
			report(false);
		};
		// Played again from the end: its position counts once more.
		const onRestart = () => {
			ended = false;
		};
		player.addEventListener("play", onRestart);
		player.addEventListener("seeking", onRestart);
		player.addEventListener("timeupdate", onTimeUpdate);
		player.addEventListener("pause", onPause);
		player.addEventListener("ended", onEnded);
		return () => {
			player.removeEventListener("timeupdate", onTimeUpdate);
			player.removeEventListener("pause", onPause);
			player.removeEventListener("ended", onEnded);
			player.removeEventListener("play", onRestart);
			player.removeEventListener("seeking", onRestart);
			// Closing the player or switching episodes keeps the last position.
			if (!ended && position > 0) report(false);
		};
	}, [playerRef, active]);
}

/** Previous and next buttons for the neighbouring episodes. */
function useEpisodeButtons(
	playerRef: React.RefObject<MoviElement | null>,
	episodes: Episodes | undefined,
	title: string,
) {
	// The page's latest, without queueing the buttons anew.
	const go = useRef(episodes?.go);
	go.current = episodes?.go;
	const previous = episodes?.previous;
	const next = episodes?.next;
	useEffect(() => {
		const player = playerRef.current;
		if (!player || (!previous && !next)) return;
		return queueEpisodes(player, {
			title,
			previousTitle: previous,
			nextTitle: next,
			onStep: (step) => go.current?.(step),
		});
	}, [playerRef, title, previous, next]);
}
