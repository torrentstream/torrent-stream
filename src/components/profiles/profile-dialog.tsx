"use client";

import { Check, Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import {
	addProfile,
	editProfile,
	removeProfile,
	setProfileLanguage,
} from "@/app/profile-actions";
import { LanguageFlag } from "@/components/language-flag";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type Profile, profileColors } from "@/lib/profiles/watch";
import { cn } from "@/lib/utils";
import { useProfiles } from "./profile-provider";

export function ProfileAvatar({
	profile,
	className,
}: {
	profile: Pick<Profile, "name" | "color">;
	className?: string;
}) {
	return (
		<span
			aria-hidden="true"
			className={cn(
				"inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white uppercase",
				className,
			)}
			style={{ backgroundColor: profile.color }}
		>
			{Array.from(profile.name.trim())[0] ?? "?"}
		</span>
	);
}

/** Shows the active profile in the navigation bar and opens the picker. */
export function ProfileButton() {
	const { t } = useLanguage();
	const { profile, setPickerOpen } = useProfiles();
	return (
		<button
			type="button"
			onClick={() => setPickerOpen(true)}
			aria-label={
				profile
					? t("Profile: {name}. Switch profile", { name: profile.name })
					: t("Switch profile")
			}
			title={profile?.name}
			className="inline-flex size-10 shrink-0 items-center justify-center rounded-full transition hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400"
		>
			{profile ? (
				<ProfileAvatar profile={profile} className="size-8 text-sm" />
			) : (
				<span className="size-8 rounded-full bg-secondary" />
			)}
		</button>
	);
}

type Editing = { mode: "add" } | { mode: "edit"; profile: Profile } | null;

export function ProfileDialog() {
	const { pickerOpen, pickerRequired, setPickerOpen } = useProfiles();
	const popup = useRef<HTMLDivElement>(null);
	return (
		<Dialog
			open={pickerOpen}
			// Stays open while a profile has to be chosen.
			onOpenChange={setPickerOpen}
		>
			<DialogContent
				ref={popup}
				// The first profile only for the keyboard: opened by a click or with
				// the page, it would look chosen.
				initialFocus={(type) => type === "keyboard" || popup.current}
				showCloseButton={!pickerRequired}
				className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
			>
				<ProfilePicker />
			</DialogContent>
		</Dialog>
	);
}

/** The dialog's content; it starts over each time the dialog opens. */
function ProfilePicker() {
	const { t } = useLanguage();
	const {
		profiles,
		profile: active,
		chooseProfile,
		refreshProfiles,
	} = useProfiles();
	const [managingOn, setManaging] = useState(false);
	// Nothing to manage once the last profile is deleted: it is to be added.
	const managing = managingOn && profiles.length > 0;
	const [editing, setEditing] = useState<Editing>(null);
	return editing ? (
		<ProfileForm
			key={editing.mode === "edit" ? editing.profile.id : "new"}
			profile={editing.mode === "edit" ? editing.profile : undefined}
			onDone={async (saved) => {
				await refreshProfiles();
				setEditing(null);
				if (saved && editing.mode === "add") chooseProfile(saved.id);
			}}
			onCancel={() => setEditing(null)}
		/>
	) : (
		<>
			<DialogHeader className="items-center text-center">
				<DialogTitle className="text-xl">
					{managing ? t("Manage profiles") : t("Who’s watching?")}
				</DialogTitle>
			</DialogHeader>
			{/* Two or three a row, a shorter last row centred. */}
			<ul className="flex flex-wrap justify-center gap-3">
				{profiles.map((profile) => (
					<li
						key={profile.id}
						className="w-[calc(50%-0.375rem)] sm:w-[calc((100%-1.5rem)/3)]"
					>
						<button
							type="button"
							onClick={() =>
								managing
									? setEditing({ mode: "edit", profile })
									: chooseProfile(profile.id)
							}
							aria-current={profile.id === active?.id ? "true" : undefined}
							aria-label={
								managing
									? t("Edit {name}", { name: profile.name })
									: profile.name
							}
							className="group flex w-full min-w-0 flex-col items-center gap-2 rounded-xl p-3 transition hover:bg-accent focus-visible:outline-2 focus-visible:outline-teal-400"
						>
							<span className="relative">
								<ProfileAvatar
									profile={profile}
									className={cn(
										"size-16 text-2xl ring-offset-2 ring-offset-background transition sm:size-20 sm:text-3xl",
										profile.id === active?.id && "ring-2 ring-foreground",
									)}
								/>
								{managing && (
									<span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50">
										<Pencil className="size-5 text-white" />
									</span>
								)}
							</span>
							<span className="w-full truncate text-center text-sm font-medium">
								{profile.name}
							</span>
						</button>
					</li>
				))}
				{!managing && (
					<li className="w-[calc(50%-0.375rem)] sm:w-[calc((100%-1.5rem)/3)]">
						<button
							type="button"
							onClick={() => setEditing({ mode: "add" })}
							className="flex w-full flex-col items-center gap-2 rounded-xl p-3 text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-teal-400"
						>
							<span className="flex size-16 items-center justify-center rounded-full border-2 border-dashed sm:size-20">
								<Plus className="size-6" />
							</span>
							<span className="text-sm font-medium">{t("Add profile")}</span>
						</button>
					</li>
				)}
			</ul>
			{/* Nothing to manage before the first profile. */}
			{profiles.length > 0 && (
				<DialogFooter className="sm:justify-center">
					<Button
						variant="outline"
						onClick={() => setManaging((value) => !value)}
						className="w-full sm:w-auto"
					>
						{managing ? (
							<>
								<Check />
								{t("Done")}
							</>
						) : (
							<>
								<Pencil />
								{t("Manage profiles")}
							</>
						)}
					</Button>
				</DialogFooter>
			)}
			<div className="border-t pt-4">
				<LanguageChoice profileId={active?.id} />
			</div>
		</>
	);
}

const languages = [
	{ code: "en", label: "English" },
	{ code: "hu", label: "Magyar" },
] as const;

/**
 * The interface language of the active profile, as one button each. Before
 * one is picked, the language chosen goes to the profile picked.
 */
function LanguageChoice({ profileId }: { profileId?: string }) {
	const { language, pick, t } = useLanguage();
	const router = useRouter();
	const [pending, startTransition] = useTransition();
	return (
		<fieldset
			aria-label={t("Language")}
			disabled={pending}
			className="flex justify-center gap-2"
		>
			{languages.map(({ code, label }) => (
				<button
					key={code}
					type="button"
					lang={code}
					aria-pressed={language === code}
					onClick={() => {
						if (!profileId) return pick(code);
						startTransition(async () => {
							await setProfileLanguage(profileId, code);
							// The page is drawn again in the profile's new language.
							router.refresh();
						});
					}}
					className="inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm transition hover:bg-accent focus-visible:outline-2 focus-visible:outline-teal-400 aria-pressed:border-foreground aria-pressed:bg-accent aria-pressed:font-medium"
				>
					<LanguageFlag code={code} className="size-4" />
					{label}
				</button>
			))}
		</fieldset>
	);
}

function ProfileForm({
	profile,
	onDone,
	onCancel,
}: {
	profile?: Profile;
	onDone: (saved?: Profile) => Promise<void>;
	onCancel: () => void;
}) {
	const { t } = useLanguage();
	const { profiles } = useProfiles();
	const [name, setName] = useState(profile?.name ?? "");
	const [color, setColor] = useState<string>(
		profile?.color ??
			profileColors.find(
				(candidate) => !profiles.some((other) => other.color === candidate),
			) ??
			profileColors[0],
	);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	const run = async (action: () => Promise<Profile | undefined | boolean>) => {
		setBusy(true);
		setError("");
		try {
			const result = await action();
			await onDone(typeof result === "object" ? result : undefined);
		} catch {
			setError(t("Could not save the profile."));
			setBusy(false);
		}
	};

	if (confirmDelete && profile)
		return (
			<>
				<DialogHeader>
					<DialogTitle>
						{t("Delete {name}?", { name: profile.name })}
					</DialogTitle>
					<DialogDescription>
						{t("Their watch history is deleted too. This cannot be undone.")}
					</DialogDescription>
				</DialogHeader>
				{error && <p className="text-sm text-destructive">{error}</p>}
				<DialogFooter>
					<Button variant="outline" onClick={() => setConfirmDelete(false)}>
						{t("Cancel")}
					</Button>
					<Button
						variant="destructive"
						disabled={busy}
						onClick={() => void run(() => removeProfile(profile.id))}
					>
						{t("Delete profile")}
					</Button>
				</DialogFooter>
			</>
		);

	return (
		<form
			className="grid gap-6"
			onSubmit={(event) => {
				event.preventDefault();
				if (!name.trim()) return;
				void run(() =>
					profile
						? editProfile(profile.id, name, color)
						: addProfile(name, color),
				);
			}}
		>
			<DialogHeader className="items-center text-center">
				<ProfileAvatar
					profile={{ name: name || "?", color }}
					className="size-20 text-3xl"
				/>
				<DialogTitle className="text-xl">
					{profile ? t("Edit profile") : t("Add profile")}
				</DialogTitle>
			</DialogHeader>
			<div className="grid gap-2">
				<Label htmlFor="profile-name">{t("Name")}</Label>
				<Input
					id="profile-name"
					value={name}
					maxLength={40}
					autoComplete="off"
					autoFocus
					onChange={(event) => setName(event.target.value)}
				/>
			</div>
			<fieldset className="grid gap-2">
				<legend className="mb-2 text-sm font-medium">{t("Color")}</legend>
				<div className="flex flex-wrap gap-2">
					{profileColors.map((candidate, index) => (
						<button
							key={candidate}
							type="button"
							onClick={() => setColor(candidate)}
							aria-label={t("Color {number}", { number: index + 1 })}
							aria-pressed={candidate === color}
							className="flex size-10 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition focus-visible:outline-2 focus-visible:outline-teal-400 aria-pressed:ring-2 aria-pressed:ring-foreground"
							style={{ backgroundColor: candidate }}
						>
							{candidate === color && <Check className="size-4 text-white" />}
						</button>
					))}
				</div>
			</fieldset>
			{error && <p className="text-sm text-destructive">{error}</p>}
			<DialogFooter className="gap-2 sm:justify-between">
				{profile ? (
					<Button
						type="button"
						variant="destructive"
						onClick={() => setConfirmDelete(true)}
					>
						{t("Delete profile")}
					</Button>
				) : (
					<span className="hidden sm:block" />
				)}
				<div className="flex flex-col-reverse gap-2 sm:flex-row">
					<Button type="button" variant="outline" onClick={onCancel}>
						{t("Cancel")}
					</Button>
					<Button type="submit" disabled={busy || !name.trim()}>
						{t("Save")}
					</Button>
				</div>
			</DialogFooter>
		</form>
	);
}
