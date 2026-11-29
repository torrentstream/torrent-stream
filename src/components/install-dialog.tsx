"use client";

import { Check, Copy, Loader2 } from "lucide-react";
import Link from "next/link";
import { type Dispatch, type SetStateAction, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { useProfiles } from "@/components/profiles/profile-provider";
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
import { Field, FieldDescription, FieldError } from "./ui/field";
import { Label } from "./ui/label";

type StremioAuthMethod = "key" | "credentials";

interface StremioAuthResponse {
	result: {
		authKey: string;
	};
}

interface StremioAddonCollectionResponse {
	result: {
		addons: Array<{
			manifest: unknown;
			transportUrl: string;
			transportName: string;
			flags: {
				official: boolean;
				protected: boolean;
			};
		}>;
	};
}

export function InstallDialog({
	open,
	setOpen,
	protocol,
	host,
}: {
	open: boolean;
	setOpen: Dispatch<SetStateAction<boolean>>;
	protocol: string;
	host: string;
}) {
	const { t } = useLanguage();
	// The add-on of this browser's profile, with its settings.
	const { profile } = useProfiles();
	const addonPath = `/api/addon/${profile?.id}/manifest.json`;
	const [authMethod, setAuthMethod] = useState<StremioAuthMethod>("key");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [authKey, setAuthKey] = useState("");
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [success, setSuccess] = useState(false);
	const [copied, setCopied] = useState(false);
	const https = protocol === "https:";

	const closeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
	const copyTimeoutRef = useRef<NodeJS.Timeout | null>(null);

	const handleInstall = async () => {
		setLoading(true);
		setError(null);
		setSuccess(false);

		try {
			let finalAuthKey = authKey;

			// If using credentials, fetch authKey first
			if (authMethod === "credentials") {
				if (!email || !password) {
					throw new Error("Email and password are required");
				}

				const authResponse = await fetch("https://api.strem.io/api/login", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						email,
						password,
						type: "Login",
					}),
				});

				if (!authResponse.ok) {
					throw new Error(
						"Failed to authenticate. Please check your credentials.",
					);
				}

				const authData: StremioAuthResponse = await authResponse.json();
				finalAuthKey = authData.result?.authKey;

				if (!finalAuthKey) {
					throw new Error(
						"Failed to authenticate. Please check your credentials.",
					);
				}
			} else {
				if (!authKey) {
					throw new Error("Auth key is required");
				}
			}

			// Fetch current addon collection
			const collectionResponse = await fetch(
				"https://api.strem.io/api/addonCollectionGet",
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						type: "AddonCollectionGet",
						authKey: finalAuthKey,
						update: true,
					}),
				},
			);

			if (!collectionResponse.ok) {
				throw new Error(
					"Failed to fetch addons. Please check your credentials.",
				);
			}

			const collectionData: StremioAddonCollectionResponse =
				await collectionResponse.json();

			if (!collectionData.result?.addons) {
				throw new Error(
					"Failed to fetch addons. Please check your credentials.",
				);
			}

			// Fetch the actual manifest object
			const manifestUrl = `${protocol}//${host}${addonPath}`;
			const manifestResponse = await fetch(manifestUrl);

			if (!manifestResponse.ok) {
				throw new Error("Failed to fetch addon manifest. Please try again.");
			}

			const manifest = await manifestResponse.json();

			// Prepare the addon entry with the manifest object
			const transportUrl = `${protocol}//${host}${addonPath}`;
			const newAddon = {
				transportUrl,
				transportName: "",
				flags: {
					official: false,
					protected: false,
				},
				manifest,
			};

			// Replace addon if it exists with same transportUrl, otherwise add it
			const existingAddons = collectionData.result.addons || [];
			const updatedAddons = existingAddons.some(
				(addon) => addon.transportUrl === transportUrl,
			)
				? existingAddons.map((addon) =>
						addon.transportUrl === transportUrl ? newAddon : addon,
					)
				: [...existingAddons, newAddon];

			// Update addon collection
			const setResponse = await fetch(
				"https://api.strem.io/api/addonCollectionSet",
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						type: "AddonCollectionSet",
						authKey: finalAuthKey,
						addons: updatedAddons,
					}),
				},
			);

			if (!setResponse.ok) {
				throw new Error("Failed to install addon. Please try again.");
			}

			setSuccess(true);
			setEmail("");
			setPassword("");
			setAuthKey("");

			// Close dialog after a short delay
			closeTimeoutRef.current = setTimeout(() => {
				setOpen(false);
				setSuccess(false);
			}, 3000);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to install addon.");
		} finally {
			setLoading(false);
		}
	};

	const handleCopy = async () => {
		const manifestUrl = `${protocol}//${host}${addonPath}`;

		try {
			if (navigator.clipboard) {
				await navigator.clipboard.writeText(manifestUrl);
			} else {
				// The clipboard API is unavailable on insecure origins, which is
				// exactly where this dialog is shown (except on localhost)
				const textarea = document.createElement("textarea");
				textarea.value = manifestUrl;
				textarea.style.position = "fixed";
				textarea.style.opacity = "0";
				document.body.appendChild(textarea);
				textarea.select();
				document.execCommand("copy");
				textarea.remove();
			}
		} catch {
			return;
		}

		setCopied(true);
		if (copyTimeoutRef.current) {
			clearTimeout(copyTimeoutRef.current);
		}
		copyTimeoutRef.current = setTimeout(() => setCopied(false), 2000);
	};

	const handleOpenChange = (open: boolean) => {
		if (closeTimeoutRef.current) {
			clearTimeout(closeTimeoutRef.current);
			closeTimeoutRef.current = null;
		}
		if (copyTimeoutRef.current) {
			clearTimeout(copyTimeoutRef.current);
			copyTimeoutRef.current = null;
		}
		setOpen(open);
		setTimeout(() => {
			setLoading(false);
			setError(null);
			setSuccess(false);
			setCopied(false);
			setEmail("");
			setPassword("");
			setAuthKey("");
		}, 500);
	};

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogContent
				showCloseButton={!loading}
				className="max-h-[calc(100dvh-2rem)] min-w-0 overflow-y-auto p-5 sm:p-6 [&_input]:min-h-11 [&_input]:text-base [&_button]:min-h-11"
			>
				<DialogHeader>
					<DialogTitle className="pr-10 leading-snug">
						{t("Install Stremio Addon")}
					</DialogTitle>
					<DialogDescription>
						{https
							? t("Press the button below to install the addon to Stremio.")
							: t(
									"Please authenticate with Stremio. Your credentials will be sent directly to Stremio's API from your browser. Nothing is stored on the server.",
								)}
					</DialogDescription>
				</DialogHeader>

				{!https && (
					<>
						<div className="flex gap-2">
							<Button
								variant={authMethod === "key" ? "default" : "outline"}
								className="flex-1"
								onClick={() => setAuthMethod("key")}
							>
								{t("Auth Key")}
							</Button>
							<Button
								variant={authMethod === "credentials" ? "default" : "outline"}
								className="flex-1"
								onClick={() => setAuthMethod("credentials")}
							>
								{t("Email & Password")}
							</Button>
						</div>

						{authMethod === "key" && (
							<Field>
								<Label htmlFor="authKey">{t("Stremio Auth Key")}</Label>
								<Input
									id="authKey"
									type="password"
									placeholder={t("Enter your Stremio auth key")}
									value={authKey}
									onChange={(e) => setAuthKey(e.target.value)}
									disabled={loading}
								/>
								<FieldDescription className="text-xs">
									{t(
										"Get your auth key from Stremio Web: open DevTools console and run",
									)}{" "}
									<span className="block mt-2 break-all font-mono bg-accent p-2 rounded-md">
										JSON.parse(localStorage.getItem("profile")).auth.key
									</span>
								</FieldDescription>
							</Field>
						)}

						{authMethod === "credentials" && (
							<>
								<Field>
									<Label htmlFor="email">{t("Stremio Email")}</Label>
									<Input
										id="email"
										type="email"
										placeholder={t("Enter your Stremio email")}
										value={email}
										onChange={(e) => setEmail(e.target.value)}
										disabled={loading}
									/>
								</Field>
								<Field>
									<Label htmlFor="password">{t("Stremio Password")}</Label>
									<Input
										id="password"
										type="password"
										placeholder={t("Enter your Stremio password")}
										value={password}
										onChange={(e) => setPassword(e.target.value)}
										disabled={loading}
									/>
								</Field>
							</>
						)}
					</>
				)}

				{error && <FieldError>{t(error)}</FieldError>}

				<DialogFooter className="flex-col sm:flex-col">
					{https ? (
						<Button
							nativeButton={false}
							render={<Link href={`stremio://${host}${addonPath}`} />}
							className="w-full text-white transition-all bg-[#5a4cad] hover:bg-[#695dac]"
						>
							{t("Install Addon")}
						</Button>
					) : (
						<Button
							onClick={handleInstall}
							disabled={loading || success}
							className="w-full text-white transition-all bg-[#5a4cad] hover:bg-[#695dac]"
						>
							{loading ? (
								<>
									<Loader2 className="mr-2 h-4 w-4 animate-spin" />
									{t("Installing Addon...")}
								</>
							) : success ? (
								<>
									<Check className="mr-2 h-4 w-4" />
									{t("Installed Addon Successfully!")}
								</>
							) : (
								t("Install Addon")
							)}
						</Button>
					)}
					<Button
						variant="outline"
						onClick={handleCopy}
						disabled={loading}
						className="w-full"
					>
						{copied ? (
							<>
								<Check className="mr-2 h-4 w-4" />
								{t("Copied Manifest URL!")}
							</>
						) : (
							<>
								<Copy className="mr-2 h-4 w-4" />
								{t("Copy Manifest URL")}
							</>
						)}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
