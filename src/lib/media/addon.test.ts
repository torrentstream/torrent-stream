import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
	addonCatalogs,
	catalogWindow,
	fetchCatalog,
	metaPreview,
	parseCatalogPath,
	showVideos,
} from "./addon";

test("lists each sort for movies and shows, then search", () => {
	const catalogs = addonCatalogs("hu", { movie: ["Akció"], series: [] });
	assert.deepEqual(
		catalogs.map(({ id, type, name }) => `${id} ${type} ${name}`),
		[
			"trending movie Felkapott",
			"trending series Felkapott",
			"popular movie Népszerű",
			"popular series Népszerű",
			"newest movie Legújabb",
			"newest series Legújabb",
			"rating movie Legjobbra értékelt",
			"rating series Legjobbra értékelt",
			"search movie Keresés",
			"search series Keresés",
		],
	);
	// Trending has no genre filter, nor does a type whose genres are unknown.
	assert.deepEqual(catalogs[0].extra, [{ name: "skip" }]);
	assert.deepEqual(catalogs[2].extra, [
		{ name: "genre", options: ["Akció"] },
		{ name: "skip" },
	]);
	assert.deepEqual(catalogs[3].extra, [{ name: "skip" }]);
	assert.deepEqual(catalogs[8].extra, [{ name: "search", isRequired: true }]);
});

test("reads catalog paths with their extra still encoded", () => {
	assert.deepEqual(parseCatalogPath("popular.json"), {
		id: "popular",
		genre: undefined,
		search: undefined,
		skip: 0,
	});
	assert.deepEqual(
		parseCatalogPath("popular/genre=Action%20%26%20Adventure&skip=40.json"),
		{ id: "popular", genre: "Action & Adventure", search: undefined, skip: 40 },
	);
	assert.deepEqual(parseCatalogPath("search/search=d%C5%B1ne.json"), {
		id: "search",
		genre: undefined,
		search: "dűne",
		skip: 0,
	});
	for (const path of [
		"oldest.json",
		"search.json",
		"trending/genre=Drama.json",
		"popular/skip=-1.json",
		"popular/skip=abc.json",
		"popular/search=x.json",
		"popular/a/b.json",
	])
		assert.equal(parseCatalogPath(path), undefined, path);
});

test("pages by titles already listed, though pages hold fewer", async () => {
	// Page n holds titles n0..n2 (three of a full page's twenty), 3 pages.
	const requested: number[] = [];
	const fetchPage = async (page: number) => {
		requested.push(page);
		return {
			items: [0, 1, 2].map((index) => `${page}.${index}`),
			totalPages: 3,
		};
	};
	assert.deepEqual(await catalogWindow(0, 4, fetchPage), [
		"1.0",
		"1.1",
		"1.2",
		"2.0",
	]);
	assert.deepEqual(await catalogWindow(4, 4, fetchPage), [
		"2.1",
		"2.2",
		"3.0",
		"3.1",
	]);
	assert.deepEqual(await catalogWindow(8, 4, fetchPage), ["3.2"]);
	assert.deepEqual(await catalogWindow(9, 4, fetchPage), []);
	// Titles a page repeats from the pages before count once.
	const repeating = async (page: number) => ({
		items: page === 1 ? ["a", "b"] : ["b", "c"],
		totalPages: 2,
	});
	assert.deepEqual(await catalogWindow(0, 4, repeating), ["a", "b", "c"]);
	assert.deepEqual(await catalogWindow(2, 4, repeating), ["c"]);
	// Full pages are fetched at once, without the ones after.
	requested.length = 0;
	const full = async (page: number) => {
		requested.push(page);
		return {
			items: Array.from({ length: 20 }, (_, index) => page * 100 + index),
			totalPages: 10,
		};
	};
	assert.deepEqual(await catalogWindow(40, 20, full), [
		...Array.from({ length: 20 }, (_, index) => 300 + index),
	]);
	assert.deepEqual(requested, [1, 2, 3]);
});

test("describes titles and episodes as Stremio lists them", () => {
	assert.deepEqual(
		metaPreview(
			{
				id: 1,
				media_type: "tv",
				name: "Show",
				overview: "",
				poster_path: "/p.jpg",
				backdrop_path: null,
				first_air_date: "2020-05-01",
				vote_average: 7,
				genre_ids: [18, 99],
			},
			"tt1234567",
			"series",
			[{ id: 18, name: "Dráma" }],
		),
		{
			id: "tt1234567",
			type: "series",
			name: "Show",
			poster: "https://image.tmdb.org/t/p/w500/p.jpg",
			posterShape: "poster",
			description: undefined,
			releaseInfo: "2020",
			genres: ["Dráma"],
		},
	);
	const episode = (number: number, air_date: string | null) => ({
		id: number,
		episode_number: number,
		name: number === 2 ? "" : `E${number}`,
		overview: "",
		runtime: null,
		air_date,
		still_path: null,
	});
	assert.deepEqual(
		showVideos(
			"tt1234567",
			[
				{
					season_number: 1,
					episodes: [
						episode(1, "2020-05-01"),
						episode(2, "2020-05-08"),
						episode(3, "2026-02-01"),
					],
				},
			],
			"2026-01-01",
			"hu",
		).map(({ id, title, released }) => `${id} ${title} ${released}`),
		[
			"tt1234567:1:1 E1 2020-05-01T00:00:00.000Z",
			"tt1234567:1:2 2. epizód 2020-05-08T00:00:00.000Z",
		],
	);
});

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

test("leaves watched titles out of lists, not out of search", async () => {
	const looked: string[] = [];
	globalThis.fetch = (async (input: URL) => {
		const path = input.pathname;
		const id = path.match(/^\/3\/movie\/(\d+)\/external_ids$/)?.[1];
		if (id) looked.push(id);
		const body = id
			? { imdb_id: `tt000000${id}` }
			: path.includes("/genre/")
				? { genres: [] }
				: {
						page: 1,
						total_pages: 1,
						results: [1, 2, 3].map((item) => ({
							id: item,
							title: `Film ${item}`,
							release_date: "2020-01-01",
							overview: "Leírás",
						})),
					};
		return new Response(JSON.stringify(body));
	}) as typeof fetch;
	const hidden = (_type: string, id: number) => id === 2;
	const list = await fetchCatalog(
		"movie",
		{ id: "popular", skip: 0 },
		"hu",
		"KEY",
		"2026-01-01",
		hidden,
	);
	assert.deepEqual(
		list.map((title) => title.id),
		["tt0000001", "tt0000003"],
	);
	// Watched titles are not looked up at all.
	assert.deepEqual(looked, ["1", "3"]);
	const search = await fetchCatalog(
		"movie",
		{ id: "search", search: "film", skip: 0 },
		"hu",
		"KEY",
		"2026-01-01",
		hidden,
	);
	assert.equal(search.length, 3);
});
