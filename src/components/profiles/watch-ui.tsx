"use client";

import { EllipsisVertical } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { useLanguage } from "@/components/language-provider";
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

/**
 * Opens the actions of a title or episode, from the corner of its picture
 * (see `WatchCorner`).
 */
export function MoreButton({ onClick }: { onClick: () => void }) {
	const { t } = useLanguage();
	return (
		<button
			type="button"
			onClick={onClick}
			aria-label={t("More options")}
			title={t("More options")}
			className="flex size-8 items-center justify-center rounded-full bg-black/60 text-white/80 backdrop-blur-sm transition hover:bg-black/80 hover:text-white focus-visible:outline-2 focus-visible:outline-teal-400 [&_svg]:size-4"
		>
			<EllipsisVertical />
		</button>
	);
}

/**
 * The corner of a picture that holds its button, shown when the pointer is
 * over the picture's "group/watch" or the keyboard is in it; hidden, it takes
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
 * The actions of a picture: a button in its corner and, for touch screens, a
 * long press on the picture both open them in a dialog (see
 * `WatchActionsDialog`). Spread `press` on the picture, inside a
 * "group/watch", and render `actions` beside it.
 */
export function useCardActions({
	onOpen,
	...dialog
}: Omit<ComponentProps<typeof WatchActionsDialog>, "open" | "onOpenChange"> & {
	/** Called each time the dialog opens. */
	onOpen?: () => void;
}) {
	const [open, setOpen] = useState(false);
	const openDialog = () => {
		setOpen(true);
		onOpen?.();
	};
	const press = useLongPress(openDialog);
	const actions = (
		<>
			<WatchCorner>
				<MoreButton onClick={openDialog} />
			</WatchCorner>
			<WatchActionsDialog {...dialog} open={open} onOpenChange={setOpen} />
		</>
	);
	return { press, actions };
}
