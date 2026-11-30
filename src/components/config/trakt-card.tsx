import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import useSWR, { mutate } from "swr";
import {
	cancelTraktLogin,
	checkTraktLogin,
	disconnectTrakt,
	getTraktStatus,
	startTraktLogin,
} from "@/app/profile-actions";
import { useLanguage } from "@/components/language-provider";
import { watchKey } from "@/components/profiles/profile-provider";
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
import type { DeviceCode } from "@/lib/trakt/api";
import { Section } from "./fields";

const errorMessage = (cause: unknown, fallback: string) =>
	cause instanceof Error ? cause.message : fallback;

export function TraktCard({ profileId }: { profileId?: string }) {
	const { t } = useLanguage();
	if (!profileId) return null;
	return (
		<Section title={t("Trakt")}>
			<TraktLogin profileId={profileId} />
		</Section>
	);
}

/** The profile's Trakt login: who it is logged in as, or a button to log in. */
function TraktLogin({ profileId }: { profileId: string }) {
	const { t } = useLanguage();
	const status = useSWR(["trakt-status", profileId], () =>
		getTraktStatus(profileId),
	);
	const [code, setCode] = useState<DeviceCode>();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();
	// Trakt's history comes in after the login shows.
	const [importing, setImporting] = useState(false);

	const connect = async () => {
		setBusy(true);
		setError(undefined);
		try {
			setCode(await startTraktLogin(profileId));
		} catch (cause) {
			setError(errorMessage(cause, "Trakt is not available. Try again later."));
		} finally {
			setBusy(false);
		}
	};

	const disconnect = async () => {
		setBusy(true);
		setError(undefined);
		try {
			await disconnectTrakt(profileId);
			await status.mutate();
		} catch (cause) {
			setError(errorMessage(cause, "Could not log out of Trakt."));
		} finally {
			setBusy(false);
		}
	};

	const data = status.data;
	const connected = data?.username && !data.expired;
	return (
		<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div className="min-w-0 text-sm">
				<p className="font-medium">
					{!data
						? t("Checking Trakt…")
						: connected
							? t("Logged in as {name}", { name: data.username ?? "" })
							: data.expired
								? t("The Trakt login of this profile expired.")
								: t("This profile is not logged in to Trakt.")}
				</p>
				<p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
					{connected && importing
						? t("Importing the Trakt watch history…")
						: connected
							? t(
									"What this profile plays is scrobbled to Trakt. Logging out keeps the watch history here.",
								)
							: t("Log in to scrobble what this profile plays to Trakt.")}
				</p>
				{error && (
					<p role="alert" className="mt-1 text-xs text-destructive">
						{t(error)}
					</p>
				)}
			</div>
			{data &&
				(connected ? (
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						onClick={() => void disconnect()}
					>
						{t("Log out")}
					</Button>
				) : (
					<Button type="button" disabled={busy} onClick={() => void connect()}>
						{t("Log in to Trakt")}
					</Button>
				))}
			<TraktCodeDialog
				profileId={profileId}
				code={code}
				onDone={(connectedNow) => {
					setCode(undefined);
					if (!connectedNow) return;
					void status.mutate();
					// Asked for once the import that follows the login is done.
					setImporting(true);
					void mutate(watchKey(profileId)).finally(() => setImporting(false));
				}}
			/>
		</div>
	);
}

/** Shows the code to enter on Trakt, and waits until it was entered. */
function TraktCodeDialog({
	profileId,
	code,
	onDone,
}: {
	profileId: string;
	code?: DeviceCode;
	onDone: (connected: boolean) => void;
}) {
	const { t } = useLanguage();
	const [outcome, setOutcome] = useState<string>();
	// The latest, without checking anew for it.
	const done = useRef(onDone);
	done.current = onDone;

	useEffect(() => {
		if (!code) return;
		setOutcome(undefined);
		let stopped = false;
		let timer: ReturnType<typeof setTimeout>;
		const check = async () => {
			try {
				const result = await checkTraktLogin(profileId);
				if (stopped) return;
				if (result === "connected") return done.current(true);
				if (result === "denied")
					return setOutcome("The login was declined on Trakt.");
				if (result === "expired")
					return setOutcome("The code expired. Close this and try again.");
			} catch (cause) {
				if (stopped) return;
				return setOutcome(
					errorMessage(cause, "Trakt is not available. Try again later."),
				);
			}
			timer = setTimeout(check, code.interval * 1000);
		};
		timer = setTimeout(check, code.interval * 1000);
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	}, [code, profileId]);

	return (
		<Dialog
			open={Boolean(code)}
			onOpenChange={(open) => {
				if (open) return;
				void cancelTraktLogin(profileId);
				onDone(false);
			}}
		>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t("Log in to Trakt")}</DialogTitle>
					<DialogDescription>
						{t("Open Trakt and enter this code to log this profile in.")}
					</DialogDescription>
				</DialogHeader>
				{code && (
					<div className="flex flex-col items-center gap-4 py-2">
						<p className="font-mono text-3xl font-semibold tracking-[0.3em]">
							{code.userCode}
						</p>
						<a
							className="inline-flex items-center gap-1.5 text-sm underline underline-offset-4"
							href={code.verificationUrl}
							target="_blank"
							rel="noreferrer"
						>
							{code.verificationUrl.replace(/^https?:\/\//, "")}
							<ExternalLink className="size-3.5" />
						</a>
						<p
							role={outcome ? "alert" : "status"}
							className={`text-sm ${outcome ? "text-destructive" : "text-muted-foreground"}`}
						>
							{t(outcome ?? "Waiting for the code to be entered…")}
						</p>
					</div>
				)}
				<DialogFooter>
					<DialogClose render={<Button variant="outline" />}>
						{t("Cancel")}
					</DialogClose>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
