import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fillMissingFromEnglish } from "./tmdb-fetch";

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

test("fills titles the English page lacks from their own English details", async () => {
	const requested: string[] = [];
	const english: Record<string, unknown> = {
		// TMDB ordered the English trending page differently.
		"/3/trending/movie/week": {
			results: [{ id: 2, title: "Other", overview: "Other film" }],
		},
		"/3/movie/1": { id: 1, title: "Drishyam: The Conclusion", overview: "" },
	};
	globalThis.fetch = (async (input: URL) => {
		requested.push(`${input.pathname} ${input.searchParams.get("language")}`);
		const body = english[input.pathname];
		return new Response(JSON.stringify(body ?? {}), {
			status: body ? 200 : 404,
		});
	}) as typeof fetch;

	const page = {
		results: [
			{
				id: 1,
				title: "दृश्यम: आखिरी हिस्सा",
				original_title: "दृश्यम: आखिरी हिस्सा",
				original_language: "hi",
				overview: "",
			},
			{
				id: 3,
				title: "Magyar cím",
				original_title: "Original",
				original_language: "en",
				overview: "Leírás",
			},
		],
	};
	await fillMissingFromEnglish(
		page,
		new URL(
			"https://api.themoviedb.org/3/trending/movie/week?api_key=KEY&language=hu",
		),
		"hu",
	);
	assert.equal(page.results[0].title, "Drishyam: The Conclusion");
	assert.equal(page.results[1].title, "Magyar cím");
	assert.deepEqual(requested, ["/3/trending/movie/week en", "/3/movie/1 en"]);
});
