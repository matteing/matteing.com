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
			specifier === "server-only" &&
			context.parentURL?.endsWith("/strawberry-server.ts")
		) {
			return {
				url: "data:text/javascript,export%20{}",
				shortCircuit: true,
			};
		}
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
		assert.equal(url.pathname, "/v1/music/playback");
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
	// Isolate the failure cases from the one-second playback cache.
	process.env.STRAWBERRY_MUSIC_KEY = "test-error-key";
	fetch.mock.mockImplementation(
		async () => new Response(null, { status: 404 }),
	);
	assert.equal((await GET()).status, 503);
	fetch.mock.mockImplementation(
		async () => new Response(null, { status: 503 }),
	);
	assert.equal((await GET()).status, 503);
});

const { readStrawberry, readArtwork, socketTicket } =
	await import("../lib/apple-music/strawberry-server.ts");

function stubWebsite(t, fetch) {
	const keys = ["STRAWBERRY_URL", "STRAWBERRY_MUSIC_KEY"];
	const previous = keys.map((key) => process.env[key]);
	t.after(() => {
		for (const [index, key] of keys.entries()) {
			if (previous[index] === undefined) delete process.env[key];
			else process.env[key] = previous[index];
		}
	});
	process.env.STRAWBERRY_URL = "https://strawberry.test";
	process.env.STRAWBERRY_MUSIC_KEY = t.name;
	t.mock.method(globalThis, "fetch", fetch);
}

test("fallback tabs share in-flight and recent public reads without extending playback", async (t) => {
	let release;
	let requests = 0;
	let now = 0;
	t.mock.method(performance, "now", () => now);
	const snapshot = {
		...clock,
		playback: {
			track,
			estimated_started_at: "2026-12-01T14:00:00Z",
			expires_at: "2026-12-01T14:00:10.600Z",
		},
	};
	stubWebsite(t, async (url) => {
		requests++;
		assert.equal(url.pathname, "/v1/music/playback");
		if (requests === 1)
			await new Promise((resolve) => {
				release = resolve;
			});
		return Response.json({ current: snapshot, recent: { ...clock, tracks: [] } });
	});

	const first = readStrawberry("current");
	now = 200;
	const tabs = Array.from({ length: 12 }, () => readStrawberry("current"));
	assert.equal(requests, 1);
	release();
	assert.deepEqual(await first, snapshot);
	const followers = await Promise.all(tabs);
	assert.equal(
		Date.parse(followers[0].server_time),
		Date.parse(clock.server_time) + 200,
	);
	assert.ok(
		followers.every(
			(value) =>
				value.playback.expires_at === snapshot.playback.expires_at,
		),
	);

	now = 700;
	const reused = nowPlaying(await readStrawberry("current"));
	assert.equal(reused.expiresAt, Date.parse(snapshot.playback.expires_at));
	assert.equal(getPlaybackPosition(reused).isPlaying, false);
	assert.equal(requests, 1);

	await Promise.all([readStrawberry("recent"), readStrawberry("recent")]);
	assert.equal(requests, 1);
	now = 1_201;
	await readStrawberry("current");
	assert.equal(requests, 2);
});

test("shared reads are isolated by origin, bearer key, and artwork query", async (t) => {
	const requests = [];
	stubWebsite(t, async (url, options) => {
		requests.push([url.href, options.headers.Authorization]);
		return Response.json({
			current: clock, recent: clock,
			standard: null,
			hq: null,
			dominant_color: null,
		});
	});

	const first = readStrawberry("current");
	process.env.STRAWBERRY_MUSIC_KEY = "rotated-test-key";
	const rotated = readStrawberry("current");
	process.env.STRAWBERRY_URL = "https://other-strawberry.test";
	await Promise.all([first, rotated, readStrawberry("current")]);
	assert.equal(requests.length, 3);
	assert.notEqual(requests[0][1], requests[1][1]);
	assert.notEqual(requests[1][0], requests[2][0]);

	await Promise.all([
		readArtwork("albumId", "42"),
		readArtwork("albumId", "42"),
		readArtwork("songId", "42"),
		readArtwork("albumId", "43"),
	]);
	assert.deepEqual(
		requests.slice(3).map(([url]) => new URL(url).search),
		["?album_id=42", "?song_id=42", "?album_id=43"],
	);
});

test("failed public reads are retried and each ticket uses a separate no-store POST", async (t) => {
	let gets = 0;
	let posts = 0;
	stubWebsite(t, async (url, { method, cache, body }) => {
		assert.equal(cache, "no-store");
		if (method === "GET") {
			return ++gets === 1
				? new Response(null, { status: 429 })
				: Response.json({current: clock, recent: clock});
		}
		assert.equal(method, "POST");
		assert.equal(url.pathname, "/v1/socket-tickets");
		assert.deepEqual(JSON.parse(body), {topic: "music:public"});
		return Response.json({ token: String(++posts), expires_in: 120 });
	});

	await Promise.all([
		assert.rejects(readStrawberry("recent")),
		assert.rejects(readStrawberry("recent")),
	]);
	assert.equal(gets, 1);
	await readStrawberry("recent");
	assert.equal(gets, 2);

	const tickets = await Promise.all([socketTicket(), socketTicket()]);
	assert.deepEqual(
		tickets.map(({ token }) => token),
		["1", "2"],
	);
	assert.equal(tickets[0].url, "wss://strawberry.test/music-socket");
	assert.equal(posts, 2);
});

test("Spotify live and recent data stay distinct and never use Apple lookups", () => {
	const song = { ...track, type: "spotify-track", id: "song1", album_id: "72",
		url: "https://other.invalid", artwork_url: "https://i.scdn.co/image/123abc" };
	const live = nowPlaying({ ...clock, playback: { track: song,
		estimated_started_at: clock.last_success_at, expires_at: "2026-12-01T14:00:50Z" } });
	assert.equal(live.track.url, "https://open.spotify.com/track/song1");
	assert.equal(live.track.album.coverUrl, song.artwork_url);
	assert.equal(live.track.catalogSongId, undefined);
	const history = recentHistory({ ...clock, tracks: [{ ...song, id: "song2",
		album_id: "888", artwork_url: "https://i.scdn.co.evil/image/id" }],
		stale: false, unavailable: false });
	assert.equal(history.albums[0].coverUrl, "");
	assert.equal(history.albums[0].url, "https://open.spotify.com/album/888");
	assert.notEqual(history.albums[0].id, live.track.album.id);
});
