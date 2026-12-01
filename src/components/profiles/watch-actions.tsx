"use client";

import { Eye, EyeOff, Info, Loader2, Play, X } from "lucide-react";
import Link from "next/link";
import { type PointerEvent, useRef } from "react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";

/** How long a touch has to rest on a card to open its actions. */
const longPressDelay = 500;

/**
 * Calls `onLongPress` when a touch rests on the element. Mouse presses are
 * ignored, and lifting the finger after a long press clicks nothing, neither
 * the element nor the dialog it opened.
 */
export function useLongPress(onLongPress: () => void) {
	const press = useRef<{
		timer?: ReturnType<typeof setTimeout>;
		x: number;
		y: number;
		fired: boolean;
	}>({ x: 0, y: 0, fired: false });
	const end = () => {
		clearTimeout(press.current.timer);
		press.current.timer = undefined;
	};
	const handlers = {
		onPointerDown: (event: PointerEvent) => {
			if (event.pointerType === "mouse") return;
			end();
			press.current = {
				x: event.clientX,
				y: event.clientY,
				fired: false,
				timer: setTimeout(() => {
					press.current.timer = undefined;
					press.current.fired = true;
					navigator.vibrate?.(10);
					onLongPress();
				}, longPressDelay),
			};
		},
		onPointerMove: (event: PointerEvent) => {
			const { x, y } = press.current;
			if (Math.hypot(event.clientX - x, event.clientY - y) > 10) end();
		},
		onPointerUp: end,
		onPointerCancel: end,
		onPointerLeave: end,
		// The browser's own long-press menu would cover the dialog.
		onContextMenu: (event: { preventDefault: () => void }) => {
			if (press.current.timer !== undefined || press.current.fired)
				event.preventDefault();
		},
		// A cancelled touch end makes no click; for a pen, the click is caught.
		onTouchEnd: (event: { preventDefault: () => void }) => {
			if (!press.current.fired) return;
			press.current.fired = false;
			event.preventDefault();
		},
		onClickCapture: (event: {
			preventDefault: () => void;
			stopPropagation: () => void;
		}) => {
			if (!press.current.fired) return;
			press.current.fired = false;
			event.preventDefault();
			event.stopPropagation();
		},
	};
	return handlers;
}

/** Classes that keep a long press from selecting text or opening the image menu. */
export const longPressClass = "select-none [-webkit-touch-callout:none]";

/** The actions of a card, opened by its info button or a long press. */
export function WatchActionsDialog({
	open,
	onOpenChange,
	title,
	detail,
	description,
	marks,
	onMarkWatched,
	onMarkUnwatched,
	info,
	onPlay,
	playLabel,
	playPending,
	onRemove,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	/** A short line under the title, such as the episode and time left. */
	detail?: string;
	/** Its summary. */
	description?: string;
	/** What the mark buttons mark, named on them; unnamed by default. */
	marks?: "show" | "episode";
	onMarkWatched?: () => void;
	onMarkUnwatched?: () => void;
	/** Its page, to open, and what its button says. */
	info?: { href: string; label: string };
	onPlay?: () => void;
	/** What the play button says; "Play episode" by default. */
	playLabel?: string;
	/** A busy button stands where the play button will be. */
	playPending?: boolean;
	/** Takes the title off "Continue watching", keeping its progress. */
	onRemove?: () => void;
}) {
	const { t } = useLanguage();
	const run = (action: () => void) => () => {
		onOpenChange(false);
		action();
	};
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle className="pr-8 leading-snug">{title}</DialogTitle>
					{(detail || description) && (
						<DialogDescription
							render={<div />}
							className="max-h-[40vh] space-y-2 overflow-y-auto"
						>
							{detail && <p className="text-xs font-medium">{detail}</p>}
							{description && <p>{description}</p>}
						</DialogDescription>
					)}
				</DialogHeader>
				<div className="grid gap-2">
					{onPlay && (
						<Button size="lg" onClick={run(onPlay)}>
							<Play className="fill-current" />
							{playLabel ?? t("Play episode")}
						</Button>
					)}
					{!onPlay && playPending && (
						<Button
							size="lg"
							disabled
							aria-label={t("Loading")}
							// Busy, not unavailable: it looks like the button to come.
							className="disabled:opacity-100"
						>
							<Loader2 className="animate-spin" />
						</Button>
					)}
					{info && (
						<Button
							size="lg"
							variant="outline"
							nativeButton={false}
							render={
								<Link href={info.href} onClick={() => onOpenChange(false)} />
							}
						>
							<Info />
							{info.label}
						</Button>
					)}
					{onMarkWatched && (
						<Button size="lg" variant="outline" onClick={run(onMarkWatched)}>
							<Eye />
							{t(
								marks === "show"
									? "Mark show as watched"
									: marks === "episode"
										? "Mark episode as watched"
										: "Mark as watched",
							)}
						</Button>
					)}
					{onMarkUnwatched && (
						<Button
							size="lg"
							variant="destructive"
							onClick={run(onMarkUnwatched)}
						>
							<EyeOff />
							{t(
								marks === "show"
									? "Mark show as unwatched"
									: marks === "episode"
										? "Mark episode as unwatched"
										: "Mark as unwatched",
							)}
						</Button>
					)}
					{onRemove && (
						<Button size="lg" variant="destructive" onClick={run(onRemove)}>
							<X />
							{t("Remove from Continue watching")}
						</Button>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}
