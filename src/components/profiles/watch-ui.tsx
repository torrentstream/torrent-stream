"use client";

import { Eye, EyeOff, Info, Play, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useLongPress, WatchActionsDialog } from "./watch-actions";

/**
 * A thin progress line along the bottom edge of a picture: red up to `share`,
 * full and green once watched. Screen readers hear it as text.
 */
export function ProgressBar({
	share,
	watched,
	className,
}: {
	share: number | undefined;
	watched?: boolean;
	className?: string;
}) {
	const { t } = useLanguage();
	if (!watched && share === undefined) return null;
	const percent = watched ? 100 : Math.round((share ?? 0) * 100);
	return (
		<span
			className={cn("absolute inset-x-0 bottom-0 h-1 bg-black/60", className)}
		>
			<span
				aria-hidden="true"
				className={cn("block h-full", watched ? "bg-green-500" : "bg-red-600")}
				style={{ width: `${Math.max(percent, 3)}%` }}
			/>
			<span className="sr-only">
				{watched ? t("Watched") : t("{percent}% watched", { percent })}
			</span>
		</span>
	);
}

const cardActionClass =
	"flex size-8 items-center justify-center rounded-full bg-black/60 text-white/80 backdrop-blur-sm transition hover:bg-black/80 hover:text-white focus-visible:outline-2 focus-visible:outline-teal-400 [&_svg]:size-4";

/** Opens the page of `subject` (a title or episode). */
export function InfoButton({
	subject,
	href,
	onClick,
}: {
	subject: string;
	/** Either a page to open, or what a click does instead. */
	href?: string;
	onClick?: () => void;
}) {
	const { t } = useLanguage();
	const props = {
		"aria-label": t("Details of {title}", { title: subject }),
		title: t("Details"),
		className: cardActionClass,
	};
	return href ? (
		<Link href={href} {...props}>
			<Info />
		</Link>
	) : (
		<button type="button" onClick={onClick} {...props}>
			<Info />
		</button>
	);
}

/** Plays `subject` at once, its stream chosen without asking. */
export function PlayButton({
	subject,
	onClick,
}: {
	subject: string;
	onClick: () => void;
}) {
	const { t } = useLanguage();
	return (
		<button
			type="button"
			onClick={onClick}
			aria-label={t("Play {title}", { title: subject })}
			title={t("Play")}
			className={cardActionClass}
		>
			<Play />
		</button>
	);
}

/**
 * A small round button in the corner of a picture that asks before acting on
 * `subject`. Its tooltip is the action, unless `tooltip` says it better.
 */
function CardAction({
	label,
	tooltip,
	subject,
	confirmTitle,
	confirmLabel,
	destructive,
	onConfirm,
	children,
}: {
	label: string;
	tooltip?: string;
	subject: string;
	confirmTitle: string;
	confirmLabel: string;
	destructive?: boolean;
	onConfirm: () => void;
	children: ReactNode;
}) {
	const { t } = useLanguage();
	const [open, setOpen] = useState(false);
	return (
		<>
			<button
				type="button"
				onClick={() => setOpen(true)}
				aria-label={label}
				title={tooltip ?? confirmLabel}
				className={cardActionClass}
			>
				{children}
			</button>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>{confirmTitle}</DialogTitle>
						<DialogDescription>{subject}</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<DialogClose render={<Button variant="outline" />}>
							{t("Cancel")}
						</DialogClose>
						<Button
							variant={destructive ? "destructive" : "default"}
							onClick={() => {
								setOpen(false);
								onConfirm();
							}}
						>
							{confirmLabel}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}

/**
 * Marks `subject` (a title or episode) as watched, or unwatched once it is,
 * after asking. Its icon shows which.
 */
function WatchedButton({
	subject,
	watched,
	onMarkWatched,
	onMarkUnwatched,
}: {
	subject: string;
	watched: boolean;
	onMarkWatched: () => void;
	onMarkUnwatched: () => void;
}) {
	const { t } = useLanguage();
	return watched ? (
		<CardAction
			label={t("Mark {title} as not watched", { title: subject })}
			subject={subject}
			confirmTitle={t("Mark as not watched?")}
			confirmLabel={t("Mark as not watched")}
			destructive
			onConfirm={onMarkUnwatched}
		>
			<EyeOff />
		</CardAction>
	) : (
		<CardAction
			label={t("Mark {title} as watched", { title: subject })}
			subject={subject}
			confirmTitle={t("Mark as watched?")}
			confirmLabel={t("Mark as watched")}
			onConfirm={onMarkWatched}
		>
			<Eye />
		</CardAction>
	);
}

/**
 * The corner of a picture that holds its buttons, shown when the pointer is
 * over the picture's "group/watch" or the keyboard is in it; hidden, they take
 * no taps. Touch screens use a long press on the picture instead.
 */
export function WatchCorner({ children }: { children: ReactNode }) {
	return (
		<div className="pointer-events-none absolute top-2 right-2 flex gap-1.5 opacity-0 transition-opacity group-hover/watch:pointer-events-auto group-hover/watch:opacity-100 group-has-[:focus-visible]/watch:pointer-events-auto group-has-[:focus-visible]/watch:opacity-100 [@media(hover:none)]:hidden">
			{children}
		</div>
	);
}

/**
 * The watched mark of a picture: a button in its corner (see `WatchCorner`)
 * and, for touch screens, the same action in a dialog a long press on the
 * picture opens. Spread `press` on the picture, inside a "group/watch", and
 * render `marks` beside it.
 */
export function useWatchMarks({
	subject,
	watched,
	onMarkWatched,
	onMarkUnwatched,
	overview,
	onInfo,
	onPlay,
}: {
	subject: string;
	/** Its description, shown in the long-press dialog. */
	overview?: string;
	watched: boolean;
	onMarkWatched: () => void;
	onMarkUnwatched: () => void;
	/** Shows more about `subject`, from an info button beside the mark. */
	onInfo?: () => void;
	/** Plays `subject`, from a button before the others. */
	onPlay?: () => void;
}) {
	const [open, setOpen] = useState(false);
	const press = useLongPress(() => setOpen(true));
	const marks = (
		<>
			<WatchCorner>
				{onPlay && <PlayButton subject={subject} onClick={onPlay} />}
				{onInfo && <InfoButton subject={subject} onClick={onInfo} />}
				<WatchedButton
					subject={subject}
					watched={watched}
					onMarkWatched={onMarkWatched}
					onMarkUnwatched={onMarkUnwatched}
				/>
			</WatchCorner>
			<WatchActionsDialog
				open={open}
				onOpenChange={setOpen}
				title={subject}
				description={overview || undefined}
				onPlay={onPlay}
				onMarkWatched={watched ? undefined : onMarkWatched}
				onMarkUnwatched={watched ? onMarkUnwatched : undefined}
			/>
		</>
	);
	return { press, marks };
}

/**
 * Takes `subject` off "Continue watching" until it is played again, after
 * asking. Its progress stays.
 */
export function RemoveFromRowButton({
	subject,
	onClick,
}: {
	subject: string;
	onClick: () => void;
}) {
	const { t } = useLanguage();
	return (
		<CardAction
			label={t("Remove {title} from Continue watching", { title: subject })}
			tooltip={t("Remove from Continue watching")}
			subject={subject}
			confirmTitle={t("Remove from Continue watching?")}
			confirmLabel={t("Remove")}
			destructive
			onConfirm={onClick}
		>
			<X />
		</CardAction>
	);
}
