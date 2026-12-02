import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { getPlaybackPosition } from "../lib/apple-music/playback.mjs";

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
		if (
			specifier === "./normalize" &&
			context.parentURL?.endsWith("/strawberry.ts")
		) {
			return {
				url: new URL("../lib/apple-music/normalize.ts", import.meta.url)
					.href,
				shortCircuit: true,
			};
		}
		return next(specifier, context);
	},
});
const { nowPlaying, recentHistory } =
	await import("../lib/apple-music/strawberry.ts");
const clock = {
	revision: 10,
	server_time: "2026-12-01T14:00:10Z",
	last_success_at: "2026-12-01T14:00:05Z",
};
const track = {
	type: "songs",
	id: "72",
	name: "First song",
	artist: "Artist",
	album: "Album",
	duration_ms: 120000,
	album_id: "15",
	url: "https://music.apple.com/us/song/72",
	artwork_url: "https://is1-ssl.mzstatic.com/image/{w}x{h}.jpg",
};

test("the Strawberry lease advances on server time and expires locally", () => {
	assert.equal(nowPlaying({ ...clock, playback: null }).isPlaying, false);
	const state = nowPlaying({
		...clock,
		playback: {
			track,
			estimated_started_at: "2026-12-01T14:00:00Z",
			expires_at: "2026-12-01T14:00:50Z",
		},
	});
	assert.equal(state.revision, 10);
	assert.equal(
		state.track.album.coverUrl,
		"https://is1-ssl.mzstatic.com/image/600x600.jpg",
	);
	assert.equal(getPlaybackPosition(state, 1000).currentTime, 11000);
	assert.equal(getPlaybackPosition(state, 40000).isPlaying, false);
});

test("recent albums survive playback expiry and preserve upstream availability", () => {
	const recent = recentHistory({
		...clock,
		tracks: [track, { ...track, id: "73" }],
		stale: true,
		unavailable: false,
	});
	assert.deepEqual(
		recent.albums.map((a) => a.id),
		["15"],
	);
	assert.equal(recent.stale, true);
	assert.deepEqual(recent.latestTrack, {
		name: track.name,
		artist: track.artist,
	});
	assert.equal(
		recentHistory({ ...clock, tracks: [], stale: false, unavailable: true })
			.latestTrack,
		undefined,
	);
	assert.equal(recent.fetchedAt, Date.parse(clock.last_success_at));
	for (const unavailable of [true, false]) {
		assert.equal(
			recentHistory({ ...clock, tracks: [], stale: false, unavailable })
				.unavailable,
			unavailable,
		);
	}
});

test("a renewed lease can keep a track of unknown length visible", () => {
	const state = nowPlaying({
		...clock,
		playback: {
			track: { ...track, duration_ms: null },
			estimated_started_at: "2026-12-01T13:59:00Z",
			expires_at: "2026-12-01T14:00:50Z",
		},
	});
	assert.equal(getPlaybackPosition(state, 0).isPlaying, true);
	assert.equal(getPlaybackPosition(state, 40000).isPlaying, false);
});

test("snapshot proxy uses one upstream request for both projections and preserves legacy mode", async (t) => {
	const { GET } = await import("../app/api/music/snapshot/route.ts");
	const fetch = t.mock.method(globalThis, "fetch", async (url) => {
		assert.equal(url.pathname, "/v1/music/snapshot");
		return Response.json({
			current: { ...clock, playback: null },
			recent: { ...clock, tracks: [], unavailable: false, stale: false },
		});
	});
	process.env.MUSIC_SOURCE = "legacy";
	assert.equal((await GET()).status, 204);
	assert.equal(fetch.mock.callCount(), 0);
	process.env.MUSIC_SOURCE = "strawberry";
	process.env.STRAWBERRY_MUSIC_KEY = "test-key";
	const response = await GET();
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("Cache-Control"), "no-store");
	const { current, recent } = await response.json();
	assert.equal(current.revision, clock.revision);
	assert.equal(recent.revision, current.revision);
	assert.equal(fetch.mock.callCount(), 1);
	fetch.mock.mockImplementation(
		async () => new Response(null, { status: 404 }),
	);
	assert.equal((await GET()).status, 204);
	fetch.mock.mockImplementation(
		async () => new Response(null, { status: 503 }),
	);
	assert.equal((await GET()).status, 503);
});
