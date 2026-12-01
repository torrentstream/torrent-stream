import { useLanguage } from "@/components/language-provider";
import type { RuntimeConfig } from "@/lib/config/schema";
import { NumberField, Section, SpeedField } from "./fields";

export function TorrentCard({
	config,
	update,
}: {
	config: RuntimeConfig;
	update: (recipe: (config: RuntimeConfig) => void) => void;
}) {
	const { t } = useLanguage();
	return (
		<Section title={t("Torrents")}>
			<div className="grid gap-4 sm:grid-cols-2">
				<SpeedField
					label={t("Download limit")}
					value={config.torrent.downloadLimit}
					onChange={(value) =>
						update((next) => {
							next.torrent.downloadLimit = value;
						})
					}
				/>
				<SpeedField
					label={t("Upload limit")}
					value={config.torrent.uploadLimit}
					onChange={(value) =>
						update((next) => {
							next.torrent.uploadLimit = value;
						})
					}
				/>
				<NumberField
					label={t("Add timeout")}
					description={t("How long to wait for a torrent's metadata.")}
					value={config.torrent.addTimeout / 1000}
					unit={t("seconds")}
					min={1}
					valueResolution={1 / 1000}
					onChange={(value) =>
						update((next) => {
							next.torrent.addTimeout = Math.round(value * 1000);
						})
					}
				/>
				<NumberField
					label={t("Stream idle timeout")}
					description={t(
						"How long a stream stays open after the player stops requesting data.",
					)}
					value={config.torrent.idleTimeout / 1000}
					unit={t("seconds")}
					min={1}
					valueResolution={1 / 1000}
					onChange={(value) =>
						update((next) => {
							next.torrent.idleTimeout = Math.round(value * 1000);
						})
					}
				/>
				<NumberField
					label={t("Torrent removal delay")}
					description={t(
						"How long a torrent that is no longer streamed or seeded stays loaded.",
					)}
					value={config.torrent.removeTimeout / 1000}
					unit={t("seconds")}
					min={0}
					valueResolution={1 / 1000}
					onChange={(value) =>
						update((next) => {
							next.torrent.removeTimeout = Math.round(value * 1000);
						})
					}
				/>
				<NumberField
					label={t("Web request timeout")}
					description={t(
						"How long to wait for provider and metadata requests.",
					)}
					value={config.search.requestTimeout / 1000}
					unit={t("seconds")}
					min={1}
					valueResolution={1 / 1000}
					onChange={(value) =>
						update((next) => {
							next.search.requestTimeout = Math.round(value * 1000);
						})
					}
				/>
			</div>
		</Section>
	);
}
