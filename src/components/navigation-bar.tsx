"use client";

import { Activity, ArrowLeft, Compass, Menu, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { getTorrentCount } from "@/app/actions";
import { useLanguage } from "@/components/language-provider";
import { useContinueItems } from "@/components/profiles/continue-watching";
import { cn } from "@/lib/utils";
import { InstallButton } from "./install-button";
import { Logo } from "./logo";
import { ProfileButton } from "./profiles/profile-dialog";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "./ui/sheet";

const links = [
	{ href: "/", label: "Browse", icon: Compass },
	{ href: "/torrents", label: "Torrents", icon: Activity },
	{ href: "/config", label: "Configuration", icon: Settings },
];
const iconClass =
	"inline-flex size-10 items-center justify-center rounded-md transition hover:bg-accent hover:text-accent-foreground";

/**
 * What there is to continue, and the torrents running: numbers for the menu.
 * The torrents start from the count the page was rendered with.
 */
function useCounts(initialTorrents: number): Record<string, number> {
	const torrents = useSWR("torrent-count", getTorrentCount, {
		fallbackData: initialTorrents,
		refreshInterval: 5000,
	});
	return {
		"/": useContinueItems().length,
		"/torrents": torrents.data ?? 0,
	};
}

function CountBadge({
	count,
	className,
}: {
	count: number;
	className?: string;
}) {
	if (!count) return null;
	return (
		<span
			aria-hidden="true"
			className={cn(
				"min-w-4 rounded-full border bg-background px-1 text-center text-[10px] font-semibold leading-4 text-foreground tabular-nums",
				className,
			)}
		>
			{count > 99 ? "99+" : count}
		</span>
	);
}

export function NavigationBar({
	initialTorrentCount,
}: {
	/** The torrents running when the page was rendered. */
	initialTorrentCount: number;
}) {
	const { t } = useLanguage();
	const pathname = usePathname();
	const router = useRouter();
	const [open, setOpen] = useState(false);
	const counts = useCounts(initialTorrentCount);
	const name = (href: string, label: string) =>
		counts[href] ? `${t(label)} (${counts[href]})` : t(label);
	return (
		<nav
			className="sticky top-0 z-40 shrink-0 bg-card border-b"
			aria-label={t("Main navigation")}
		>
			<div className="container mx-auto flex items-center justify-between gap-3 px-4 py-4 sm:px-6">
				<div className="flex min-w-0 items-center gap-3">
					{/^\/(movie|tv)\/\d+$/.test(pathname) && (
						<button
							type="button"
							onClick={() => {
								if (window.history.length > 1) router.back();
								else router.replace("/");
							}}
							aria-label={t("Go back")}
							title={t("Go back")}
							className={`${iconClass} shrink-0`}
						>
							<ArrowLeft className="size-5" />
						</button>
					)}
					<Logo />
				</div>
				<div className="hidden items-center gap-2 sm:flex">
					{links.map(({ href, label, icon: Icon }) => (
						<Link
							key={href}
							href={href}
							aria-label={name(href, label)}
							title={name(href, label)}
							aria-current={pathname === href ? "page" : undefined}
							className={`${iconClass} relative`}
						>
							<Icon className="size-4" />
							<CountBadge
								count={counts[href] ?? 0}
								className="absolute top-0.5 right-0.5"
							/>
						</Link>
					))}
					<InstallButton />
					<ProfileButton />
				</div>
				<div className="flex items-center gap-1 sm:hidden">
					<ProfileButton />
					<Sheet open={open} onOpenChange={setOpen}>
						<SheetTrigger aria-label={t("Open menu")} className={iconClass}>
							<Menu className="size-5" />
						</SheetTrigger>
						<SheetContent>
							<SheetTitle className="sr-only">{t("Navigation")}</SheetTitle>
							<div className="flex flex-col gap-2 px-4 pt-16">
								{links.map(({ href, label, icon: Icon }) => (
									<Link
										key={href}
										href={href}
										onClick={() => setOpen(false)}
										aria-current={pathname === href ? "page" : undefined}
										className="flex min-h-11 items-center gap-3 rounded-md px-3 hover:bg-accent aria-[current=page]:bg-accent"
									>
										<Icon className="size-4" />
										{t(label)}
										<CountBadge
											count={counts[href] ?? 0}
											className="ml-auto text-xs leading-5 min-w-5"
										/>
									</Link>
								))}
								<div className="pt-2">
									<InstallButton fullWidth />
								</div>
							</div>
						</SheetContent>
					</Sheet>
				</div>
			</div>
		</nav>
	);
}
