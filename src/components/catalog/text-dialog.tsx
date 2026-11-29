"use client";

import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";

/** A whole text, such as a description, in a dialog headed `title`. */
export function TextDialog({
	open,
	onOpenChange,
	title,
	text,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	text: string;
}) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
				<DialogHeader>
					<DialogTitle className="pr-8 leading-snug">{title}</DialogTitle>
				</DialogHeader>
				<p className="min-h-0 overflow-y-auto text-sm leading-7 text-foreground/80">
					{text}
				</p>
			</DialogContent>
		</Dialog>
	);
}
