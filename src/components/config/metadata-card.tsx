import { useLanguage } from "@/components/language-provider";
import type { RuntimeConfig } from "@/lib/config/schema";
import { NumberField, PasswordField, Section, Toggle } from "./fields";

export function MetadataCard({
	config,
	update,
}: {
	config: RuntimeConfig;
	update: (recipe: (next: RuntimeConfig) => void) => void;
}) {
	const { t } = useLanguage();
	return (
		<Section title={t("Catalog")}>
			<div className="space-y-2">
				<PasswordField
					id="tmdb-api-key"
					label={t("TMDB API key")}
					autoComplete="off"
					value={config.tmdbApiKey || ""}
					onChange={(value) =>
						update((next) => {
							next.tmdbApiKey = value;
						})
					}
				/>
				<p className="text-xs leading-relaxed text-muted-foreground">
					{t(
						"Used for movie and TV metadata. Leave empty to use the default key. Get an API key from your",
					)}{" "}
					<a
						className="underline underline-offset-4"
						href="https://www.themoviedb.org/settings/api"
						target="_blank"
						rel="noreferrer"
					>
						{t("TMDB account")}
					</a>
					.
				</p>
			</div>
			<NumberField
				label={t("Continue watching")}
				description={t(
					"Hide titles from Continue watching after this many days without playing. 0 never hides them.",
				)}
				unit={t("days")}
				min={0}
				value={config.continueWatchingDays}
				onChange={(value) =>
					update((next) => {
						next.continueWatchingDays = Math.round(value);
					})
				}
			/>
			<Toggle
				label={t("Hide watched titles")}
				description={t(
					"Leave watched movies, and shows with every aired episode watched, out of browsing and the Stremio addon's catalogs. Search still finds them.",
				)}
				checked={config.hideWatched}
				onChange={(checked) =>
					update((next) => {
						next.hideWatched = checked;
					})
				}
			/>
		</Section>
	);
}
