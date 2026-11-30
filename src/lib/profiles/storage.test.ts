import assert from "node:assert/strict";
import {
	chmodSync,
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";

// Profiles are kept in files, so the module loads once the tests have a
// folder of their own.
const configPath = mkdtempSync(join(tmpdir(), "profiles-test-"));
process.env.CONFIG_PATH = configPath;
let storage: typeof import("./storage");
let runtime: typeof import("../config/runtime");
before(async () => {
	storage = await import("./storage");
	runtime = await import("../config/runtime");
});

const file = (id: string) => join(configPath, "profiles", `${id}.json`);
const read = (id: string) => JSON.parse(readFileSync(file(id), "utf8"));

describe("profile storage", () => {
	it("keeps each profile in a file of its own", () => {
		const anna = storage.createProfile("Anna", "#3b82f6");
		assert.deepEqual(read(anna.id), {
			name: "Anna",
			color: "#3b82f6",
			titles: {},
			entries: {},
		});
		assert.equal(existsSync(join(configPath, "profiles.json")), false);
	});

	it("lists the profiles by name", () => {
		storage.createProfile("zoe");
		storage.createProfile("Béla");
		assert.deepEqual(
			storage.listProfiles().map((profile) => profile.name),
			["Anna", "Béla", "zoe"],
		);
	});

	it("writes a renamed profile with its watch state", () => {
		const profile = storage.createProfile("Csaba");
		storage.changeWatchState(profile.id, (state) => {
			state.titles["movie:1"] = { type: "movie", id: 1 } as never;
		});
		storage.updateProfile(profile.id, { name: "Csabi" });
		const saved = read(profile.id);
		assert.equal(saved.name, "Csabi");
		assert.deepEqual(Object.keys(saved.titles), ["movie:1"]);
	});

	it("removes the file of a deleted profile", () => {
		const profile = storage.createProfile("Dóra");
		assert.equal(storage.deleteProfile(profile.id), true);
		assert.equal(existsSync(file(profile.id)), false);
		assert.equal(storage.getProfile(profile.id), undefined);
	});

	it("keeps a profile's settings in its file, apart from config.json", () => {
		const profile = storage.createProfile("Edit");
		assert.equal(runtime.getRuntimeConfig(profile.id).config.language, "en");
		runtime.saveProfileLanguage(profile.id, "hu");
		assert.equal(read(profile.id).settings.language, "hu");
		assert.equal(runtime.getRuntimeConfig(profile.id).config.language, "hu");
		const config = JSON.parse(
			readFileSync(join(configPath, "config.json"), "utf8"),
		);
		assert.equal("profiles" in config, false);
		assert.ok(config.storage);
	});

	it("saves settings all or nothing", () => {
		const profile = storage.createProfile("Gizi");
		const configFile = join(configPath, "config.json");
		const save = (timeout: number) =>
			runtime.withProfile(profile.id, () => {
				const { config, revision } = runtime.getRuntimeConfig();
				return runtime.saveRuntimeConfig(
					{
						...config,
						torrent: { ...config.torrent, addTimeout: timeout },
						search: { ...config.search, requestTimeout: timeout },
					},
					revision,
				);
			});
		const saved = () => ({
			server: runtime.getRuntimeConfig().config.torrent.addTimeout,
			profile: runtime.getRuntimeConfig(profile.id).config.search
				.requestTimeout,
			onDisk: [
				JSON.parse(readFileSync(configFile, "utf8")).torrent.addTimeout,
				read(profile.id).settings?.search.requestTimeout,
			],
		});
		save(7000);
		const before = saved();

		// config.json cannot be written: the profile keeps its settings.
		chmodSync(configPath, 0o555);
		try {
			assert.throws(() => save(8000));
		} finally {
			chmodSync(configPath, 0o755);
		}
		assert.deepEqual(saved(), before);

		// The profile's file cannot be written: config.json is not touched.
		const profiles = join(configPath, "profiles");
		chmodSync(profiles, 0o555);
		try {
			assert.throws(() => save(9000));
		} finally {
			chmodSync(profiles, 0o755);
		}
		assert.deepEqual(saved(), before);
	});

	it("dates entries watched before dates were kept", () => {
		writeFileSync(
			file("0badc0de"),
			JSON.stringify({
				name: "Old",
				titles: {},
				entries: {
					"movie:1": { position: 0, duration: 1, watched: true, updatedAt: 7 },
					"movie:2": {
						position: 9,
						duration: 99,
						watched: false,
						updatedAt: 8,
					},
				},
			}),
		);
		global.storedProfiles = undefined;
		const entries = storage.getWatchState("0badc0de").entries;
		assert.equal(entries["movie:1"].watchedAt, 7);
		assert.equal(entries["movie:2"].watchedAt, undefined);
	});

	it("leaves no temporary files behind", () => {
		assert.deepEqual(
			readdirSync(join(configPath, "profiles")).filter(
				(name) => !name.endsWith(".json"),
			),
			[],
		);
	});
});
