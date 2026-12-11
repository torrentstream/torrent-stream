import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createDefaultRuntimeConfig,
	parseRuntimeConfig,
	profileSettings,
	serverSettings,
} from "./schema";

describe("server and profile settings", () => {
	it("split the settings in effect into the server's and a profile's", () => {
		const config = createDefaultRuntimeConfig();
		assert.deepEqual(Object.keys(serverSettings(config)).sort(), [
			"storage",
			"torrent",
		]);
		const profile = profileSettings(config);
		assert.equal("storage" in profile, false);
		assert.equal("torrent" in profile, false);
		assert.deepEqual(Object.keys(profile).sort(), [
			"continueWatchingDays",
			"hideWatched",
			"language",
			"opensubtitles",
			"providers",
			"search",
			"tmdbApiKey",
		]);
	});

	it("put back together, give the same settings", () => {
		const config = parseRuntimeConfig({
			language: "hu",
			storage: { mode: "file", path: "/media" },
			search: { languages: ["hu"] },
		});
		assert.deepEqual(
			parseRuntimeConfig({
				...profileSettings(config),
				...serverSettings(config),
			}),
			config,
		);
	});

	it("keeps a known language and falls back to English", () => {
		assert.equal(parseRuntimeConfig({ language: "hu" }).language, "hu");
		assert.equal(parseRuntimeConfig({ language: "de" }).language, "en");
		assert.equal(parseRuntimeConfig({}).language, "en");
	});

	it("takes the deployment's data folder when no storage path is saved", () => {
		assert.equal(parseRuntimeConfig({}).storage.path, "/data");
		assert.equal(
			parseRuntimeConfig({}, "/home/user/torrent-stream/data").storage.path,
			"/home/user/torrent-stream/data",
		);
		assert.equal(
			parseRuntimeConfig(
				{ storage: { path: "/media" } },
				"/home/user/torrent-stream/data",
			).storage.path,
			"/media",
		);
	});
});

describe("saved orders", () => {
	it("keep their order and get new criteria at the end", () => {
		const config = parseRuntimeConfig({
			search: { sortPriority: ["language", "quality", "seeds", "provider"] },
		});
		assert.deepEqual(config.search.sortPriority, [
			"language",
			"quality",
			"seeds",
			"provider",
			"resolution",
		]);
	});

	it("drop unknown and repeated items", () => {
		const config = parseRuntimeConfig({
			search: { sortPriority: ["seeds", "bogus", "seeds", "resolution"] },
		});
		assert.deepEqual(config.search.sortPriority, [
			"seeds",
			"resolution",
			"quality",
			"language",
			"provider",
		]);
	});

	it("put resolution first by default", () => {
		assert.equal(
			createDefaultRuntimeConfig().search.sortPriority[0],
			"resolution",
		);
	});
});
