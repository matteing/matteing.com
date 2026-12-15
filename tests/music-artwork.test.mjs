import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
	resolve(specifier, context, next) {
		if (specifier === "server-only")
			return {
				url: "data:text/javascript,export {};",
				shortCircuit: true,
			};
		if (specifier.startsWith("@/lib/apple-music/"))
			return {
				url: new URL(
					"../" + specifier.slice(2) + ".ts",
					import.meta.url,
				).href,
				shortCircuit: true,
			};
		return next(specifier, context);
	},
});
const { GET } = await import("../app/api/music/artwork/route.ts");
const request = (params) =>
	GET(
		new Request(
			"http://localhost/api/music/artwork?" + new URLSearchParams(params),
		),
	);
const standard = "https://mvod.itunes.apple.com/cover.mp4";
const clips = { standard, hq: standard, dominantColor: "#cd3456" };
const empty = { standard: null, hq: null, dominantColor: null };

test.beforeEach(() => {
	process.env.STRAWBERRY_MUSIC_KEY = "fixture-key";
	process.env.STRAWBERRY_URL = "http://localhost:4000";
});

test("album and song lookups use the server key, in either playback mode", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
		assert.deepEqual(options.headers, {
			Authorization: "Bearer fixture-key",
		});
		assert.equal(options.redirect, "error");
		assert.ok(options.signal instanceof AbortSignal);
		return Response.json({ standard, hq: standard, dominant_color: clips.dominantColor });
	});
	for (const mode of ["legacy", "strawberry"]) {
		process.env.MUSIC_SOURCE = mode;
		for (const [params, query] of [
			[{ albumId: "10", songId: "20" }, "album_id=10"],
			[{ songId: "20" }, "song_id=20"],
		]) {
			const response = await request(params);
			assert.equal(response.status, 200);
			assert.equal(
				fetch.mock.calls.at(-1).arguments[0].href,
				"http://localhost:4000/v1/music/artwork?" + query,
			);
			assert.deepEqual(await response.json(), clips);
			assert.match(response.headers.get("cache-control"), /s-maxage/);
		}
	}
});

test("invalid and old cover-only inputs never trigger remote image downloads", async (t) => {
	t.mock.method(globalThis, "fetch", () => assert.fail("unexpected fetch"));
	for (const params of [
		{},
		{ songId: "i.library" },
		{ albumId: "../../secret" },
		{ coverUrl: "https://example.com/cover.png" },
	])
		assert.equal((await request(params)).status, 400);
	const old = await request({
		coverUrl: "https://is1-ssl.mzstatic.com/image/cover.png",
	});
	assert.equal(old.status, 200);
	assert.deepEqual(await old.json(), empty);
});

test("caches static and missing covers, retries partial results and outages", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch");
	for (const [upstream, status, body, cache] of [
		[
			Response.json({ ...empty, dominant_color: "#abcdef" }),
			200,
			{ ...empty, dominantColor: "#abcdef" },
			"public",
		],
		[new Response(null, { status: 404 }), 200, empty, "public"],
		[
			Response.json({ ...clips, dominant_color: clips.dominantColor, retryable: true }),
			200,
			{ ...clips, retryable: true },
			"no-store",
		],
		[
			new Response(null, { status: 503 }),
			503,
			{ ...empty, retryable: true },
			"no-store",
		],
		[
			Response.json({
				...clips,
				standard: "https://example.org/video.mp4",
			}),
			503,
			{ ...empty, retryable: true },
			"no-store",
		],
	]) {
		fetch.mock.mockImplementation(async () => upstream);
		const response = await request({ albumId: "10" });
		assert.equal(response.status, status);
		assert.deepEqual(await response.json(), body);
		assert.ok(response.headers.get("cache-control").includes(cache));
	}
});
