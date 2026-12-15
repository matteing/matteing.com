import "server-only";
import type { ArtworkDetails } from "./types";
import type { Current, Recent, Snapshot } from "./strawberry";

export const usesStrawberry = () => process.env.MUSIC_SOURCE === "strawberry";

interface Ticket {
	token: string;
	expires_at: string;
	expires_in: number;
	topic: "music:public";
}

function origin(): URL {
	const url = new URL(
		process.env.STRAWBERRY_URL || "https://jam.matteing.com",
	);
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (
		url.username ||
		url.password ||
		url.pathname !== "/" ||
		url.search ||
		url.hash ||
		!(url.protocol === "https:" || (local && url.protocol === "http:"))
	)
		throw new Error("Invalid Strawberry origin");
	return url;
}

function requestTarget(resource: string, params?: URLSearchParams) {
	const key = process.env.STRAWBERRY_MUSIC_KEY;
	if (!key) throw new Error("Missing Strawberry website key");
	const url = new URL("/v1/" + resource, origin());
	if (params) url.search = params.toString();
	return { url, key };
}

type Target = ReturnType<typeof requestTarget>;

function strawberryRequest(
	{ url, key }: Target,
	method: "GET" | "POST",
	timeout: number,
) {
	return fetch(url, {
		method,
		redirect: "error",
		cache: "no-store",
		signal: AbortSignal.timeout(timeout),
		headers: {
			Authorization: "Bearer " + key,
			...(method === "POST" && { "Content-Type": "application/json" }),
		},
		body: method === "POST" ? JSON.stringify({ topic: "music:public" }) : undefined,
	});
}

type SharedRead<T> = {
	startedAt: number;
	reuseUntil: number;
	result: Promise<T>;
};

const playbackReads = new Map<string, SharedRead<Snapshot>>();
const artworkReads = new Map<string, SharedRead<ArtworkDetails>>();

function shareRead<T>(
	reads: Map<string, SharedRead<T>>,
	target: Target,
	reuseMs: number,
	load: () => Promise<T>,
) {
	const id = JSON.stringify([target.url.href, target.key]);
	const now = performance.now();
	let entry = reads.get(id);
	if (!entry || now >= entry.reuseUntil) {
		const read = { startedAt: now, reuseUntil: Infinity, result: load() };
		const forget = () => {
			if (reads.get(id) === read) reads.delete(id);
		};
		read.result.then(() => {
			read.reuseUntil = performance.now() + reuseMs;
			if (reuseMs) setTimeout(forget, reuseMs).unref();
			else forget();
		}, forget);
		reads.set(id, read);
		entry = read;
	}

	return { result: entry.result, ageMs: Math.ceil(now - entry.startedAt) };
}

async function readJSON<T>(target: Target, method: "GET" | "POST"): Promise<T> {
	const response = await strawberryRequest(target, method, 5000);
	if (!response.ok) throw new Error("Strawberry music unavailable");
	return response.json();
}

export async function readSnapshot(): Promise<Snapshot> {
	const target = requestTarget("music/playback");
	const { result, ageMs } = shareRead(playbackReads, target, 1000, () =>
		readJSON<Snapshot>(target, "GET"),
	);
	const snapshot = await result;
	if (!ageMs) return snapshot;

	// Adjust both clocks together without extending the playback deadline.
	function adjust<T extends Current | Recent>(view: T): T {
		return {
			...view,
			server_time: new Date(Date.parse(view.server_time) + ageMs).toISOString(),
		};
	}
	return { current: adjust(snapshot.current), recent: adjust(snapshot.recent) };
}

export async function readStrawberry<K extends keyof Snapshot>(
	resource: K,
): Promise<Snapshot[K]> {
	return (await readSnapshot())[resource];
}

export async function readArtwork(
	kind: "albumId" | "songId",
	id: string,
): Promise<ArtworkDetails> {
	const target = requestTarget(
		"music/artwork",
		new URLSearchParams({ [kind === "albumId" ? "album_id" : "song_id"]: id }),
	);
	return shareRead(artworkReads, target, 0, () => fetchArtwork(target))
		.result;
}

async function fetchArtwork(target: Target): Promise<ArtworkDetails> {
	const response = await strawberryRequest(target, "GET", 15_000);
	if (response.status === 404)
		return { standard: null, hq: null, dominantColor: null };
	if (!response.ok) throw new Error("Strawberry artwork unavailable");
	const { standard, hq, dominant_color: dominantColor, retryable } = await response.json();
	for (const clip of [standard, hq]) {
		if (
			clip !== null &&
			!(
				typeof clip === "string" &&
				clip.startsWith("https://mvod.itunes.apple.com/")
			)
		)
			throw new Error("Invalid artwork clip");
	}
	if (
		dominantColor !== null &&
		!(
			typeof dominantColor === "string" &&
			/^#[0-9a-f]{6}$/i.test(dominantColor)
		)
	)
		throw new Error("Invalid artwork color");
	return {
		standard,
		hq,
		dominantColor,
		...(retryable === true && { retryable: true }),
	};
}

export async function socketTicket() {
	const target = requestTarget("socket-tickets");
	const { token, expires_at, expires_in } = await readJSON<Ticket>(target, "POST");
	const url = new URL("/music-socket", target.url);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	return { token, expires_at, expires_in, url: url.href };
}
