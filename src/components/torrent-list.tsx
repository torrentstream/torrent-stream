"use client";

import { useAutoAnimate } from "@formkit/auto-animate/react";
import {
	Download,
	Eye,
	File,
	Film,
	Globe,
	HardDriveDownload,
	HardDriveUpload,
	Subtitles,
	Trash2,
	Upload,
	User,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Area, AreaChart } from "recharts";
import useSWR from "swr";
import { getTorrents, removeTorrent, type TorrentStats } from "@/app/actions";
import { useLanguage } from "@/components/language-provider";
import {
	type ChartConfig,
	ChartContainer,
	ChartTooltip,
	ChartTooltipContent,
} from "@/components/ui/chart";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { getReadableSpeed, roundSpeed } from "@/lib/media/file";
import { cn } from "@/lib/utils";
import { FlipNumber } from "./flip-number";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";

export function TorrentList({ torrents }: { torrents: TorrentStats }) {
	const { t } = useLanguage();
	const [cardsParent] = useAutoAnimate();

	const { data, mutate } = useSWR("torrents", getTorrents, {
		fallbackData: torrents,
		refreshInterval: 1000,
	});

	return (
		<div ref={cardsParent} className="flex flex-col gap-6">
			<div className="flex min-h-10 items-center gap-3">
				<h1 className="text-xl font-semibold">{t("Active torrents")}</h1>
				<Badge variant="secondary">{data.torrents.length}</Badge>
			</div>
			{data.torrents.length === 0 && (
				<div
					key="no-torrents"
					className="rounded-xl border bg-card p-8 text-center"
				>
					<h2 className="font-medium">{t("No active torrents")}</h2>
					<p className="mt-2 text-sm text-muted-foreground">
						{t(
							"Start watching some streams before you can monitor torrent progress on this page.",
						)}
					</p>
					<Link
						href="/"
						className="mt-4 inline-block text-sm underline underline-offset-4"
					>
						{t("Browse titles")}
					</Link>
				</div>
			)}
			{data.torrents.map((torrent) => (
				<TorrentCard
					key={torrent.infoHash}
					torrent={torrent}
					showProgress={data.showProgress}
					showDeleteFiles={data.showDeleteFiles}
					onRemoved={async () => {
						await mutate();
					}}
				/>
			))}
		</div>
	);
}

function TorrentCard({
	torrent,
	showProgress,
	showDeleteFiles,
	onRemoved,
}: {
	torrent: TorrentStats["torrents"][number];
	showProgress?: boolean;
	showDeleteFiles?: boolean;
	onRemoved: () => Promise<void>;
}) {
	const { t } = useLanguage();
	const [filesParent] = useAutoAnimate();
	const [badgeParent] = useAutoAnimate();
	const [removeDialogOpen, setRemoveDialogOpen] = useState(false);
	const [isRemoving, setIsRemoving] = useState(false);
	const [deleteFiles, setDeleteFiles] = useState(false);

	const displayName = torrent.name.split(".").join(".\u200B");

	const files = torrent.files.filter((file) => file.streamed);

	const handleRemove = async () => {
		if (isRemoving) return;
		setIsRemoving(true);
		setRemoveDialogOpen(false);
		try {
			await removeTorrent(
				torrent.infoHash,
				showDeleteFiles ? deleteFiles : undefined,
			);
			await onRemoved();
		} finally {
			setIsRemoving(false);
		}
	};

	const interval = 5;
	const maxPoints = 60;
	const chartData = torrent.historicalSpeeds
		.filter((value) => value.date.getSeconds() % interval === 0)
		.map(({ date, download, upload }) => ({
			date,
			download: roundSpeed(download),
			upload: roundSpeed(upload),
		}));
	let lastDate = chartData[chartData.length - 1]?.date ?? new Date();
	while (chartData.length < maxPoints) {
		lastDate = new Date(lastDate.getTime() + interval * 1000);
		chartData.push({ date: lastDate, download: 0, upload: 0 });
	}

	// A flat graph says nothing, so it is folded away until there is traffic.
	const hasTraffic = chartData.some(
		({ download, upload }) => download > 0 || upload > 0,
	);

	const chartConfig: ChartConfig = {
		download: { label: t("Download"), color: "white" },
		upload: { label: t("Upload"), color: "var(--chart-2)" },
	};

	return (
		<Card>
			<CardContent className="flex flex-col gap-2">
				<div className="flex flex-col-reverse md:flex-row items-start md:items-center justify-between gap-2">
					<div className="md:text-lg font-bold">{displayName}</div>
					<div ref={badgeParent} className="flex items-center gap-2">
						{torrent.streams ? (
							<Badge className="bg-green-800 text-white">
								{t("Streaming")}
							</Badge>
						) : torrent.seeding ? (
							<Badge className="bg-blue-800 text-white">{t("Seeding")}</Badge>
						) : (
							<Badge>{t("Idle")}</Badge>
						)}
						<Dialog
							open={removeDialogOpen}
							onOpenChange={(open) => {
								setRemoveDialogOpen(open);
								setDeleteFiles(false);
							}}
						>
							<DialogTrigger
								render={
									<Button
										size="xs"
										variant="destructive"
										className="h-5 rounded-full px-2 text-xs font-medium gap-1"
										disabled={isRemoving}
									/>
								}
							>
								<Trash2 />
								{t("Remove")}
							</DialogTrigger>
							<DialogContent>
								<DialogHeader>
									<DialogTitle>{t("Remove torrent?")}</DialogTitle>
									<DialogDescription>
										{t("Remove torrent?")}{" "}
										<span className="font-bold">{displayName}</span>
									</DialogDescription>
								</DialogHeader>
								{showDeleteFiles && (
									<label className="flex items-center gap-2 text-sm text-muted-foreground">
										<input
											type="checkbox"
											checked={deleteFiles}
											onChange={(e) => setDeleteFiles(e.target.checked)}
											className="accent-destructive"
										/>
										{t("Delete downloaded files")}
									</label>
								)}
								<DialogFooter>
									<DialogClose render={<Button variant="outline" />}>
										{t("No")}
									</DialogClose>
									<Button
										variant="destructive"
										onClick={handleRemove}
										disabled={isRemoving}
									>
										{t("Yes")}
									</Button>
								</DialogFooter>
							</DialogContent>
						</Dialog>
					</div>
				</div>
				<div className="flex flex-wrap gap-2">
					<div className="flex items-center gap-2 text-muted-foreground">
						<Globe size={14} />
						<span>{torrent.provider}</span>
					</div>
					<div className="flex items-center gap-2 text-muted-foreground">
						<Download size={14} />
						<FlipNumber>{torrent.downloadSpeed}</FlipNumber>
					</div>
					<div className="flex items-center gap-2 text-muted-foreground">
						<Upload size={14} />
						<FlipNumber>{torrent.uploadSpeed}</FlipNumber>
					</div>
					{showProgress && (
						<>
							<div className="flex items-center gap-2 text-muted-foreground">
								<HardDriveDownload size={14} />
								<FlipNumber>{torrent.downloaded}</FlipNumber>
							</div>
							<div className="flex items-center gap-2 text-muted-foreground">
								<HardDriveUpload size={14} />
								<FlipNumber>{torrent.uploaded}</FlipNumber>
							</div>
						</>
					)}
					<div className="flex items-center gap-2 text-muted-foreground">
						<Eye size={14} />
						<FlipNumber>{torrent.streams}</FlipNumber>
					</div>
					{torrent.account && (
						<div
							className="flex min-w-0 items-center gap-2 text-muted-foreground"
							title={t("Tracker account")}
						>
							<User size={14} className="shrink-0" />
							<span className="truncate">{torrent.account}</span>
						</div>
					)}
				</div>

				<div
					inert={!hasTraffic}
					className={cn(
						"grid transition-[grid-template-rows,margin,opacity] duration-500 ease-in-out motion-reduce:transition-none",
						hasTraffic
							? "grid-rows-[1fr] opacity-100"
							: "-mt-2 grid-rows-[0fr] opacity-0",
					)}
				>
					<div className="min-h-0 overflow-hidden">
						<ChartContainer config={chartConfig} className="aspect-auto h-32">
							<AreaChart data={chartData}>
								<defs>
									<linearGradient id="fillDownload" x1="0" y1="0" x2="0" y2="1">
										<stop
											offset="5%"
											stopColor="var(--color-download)"
											stopOpacity={0.8}
										/>
										<stop
											offset="95%"
											stopColor="var(--color-download)"
											stopOpacity={0.1}
										/>
									</linearGradient>
									<linearGradient id="fillUpload" x1="0" y1="0" x2="0" y2="1">
										<stop
											offset="5%"
											stopColor="var(--color-upload)"
											stopOpacity={0.8}
										/>
										<stop
											offset="95%"
											stopColor="var(--color-upload)"
											stopOpacity={0.1}
										/>
									</linearGradient>
								</defs>
								<Area
									dataKey="download"
									type="natural"
									fill="url(#fillDownload)"
									stroke="var(--color-download)"
									stackId="download"
								/>
								<Area
									dataKey="upload"
									type="natural"
									fill="url(#fillUpload)"
									stroke="var(--color-upload)"
									stackId="upload"
								/>
								<ChartTooltip
									cursor={false}
									content={({ active, payload }) => {
										if (!active || !payload?.length) return null;
										const date = payload[0]?.payload?.date;
										if (!date || date > new Date()) return null;
										const formattedPayload = payload.map((entry) => ({
											...entry,
											value: getReadableSpeed(entry.value as number),
										}));
										return (
											<ChartTooltipContent
												active={true}
												payload={formattedPayload}
												labelFormatter={() => date.toLocaleTimeString()}
												indicator="dot"
											/>
										);
									}}
								/>
							</AreaChart>
						</ChartContainer>
					</div>
				</div>

				<div ref={filesParent}>
					{files.length > 0 && (
						<div key="header" className="mt-4 font-semibold">
							{t("Files:")}
						</div>
					)}
					{files.map((file) => (
						<div
							key={file.path}
							className="flex items-start gap-2 text-muted-foreground"
						>
							<div className="mt-0.75">
								{file.isVideo ? (
									<Film size={14} />
								) : file.isSubtitle ? (
									<Subtitles size={14} />
								) : (
									<File size={14} />
								)}
							</div>
							<span>
								{file.name.split(".").join(".\u200B")} ({file.size})
							</span>
							{showProgress && (
								<Badge className="bg-white/20 text-white">
									<FlipNumber>{file.progress}</FlipNumber>
								</Badge>
							)}
						</div>
					))}
				</div>
			</CardContent>
		</Card>
	);
}
