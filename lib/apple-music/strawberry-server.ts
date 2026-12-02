import "server-only";
import type { ArtworkDetails } from "./types";
import type { Current, Recent, Snapshot } from "./strawberry";

export const usesStrawberry = () => process.env.MUSIC_SOURCE === "strawberry";

interface Responses {
	current: Current;
	recent: Recent;
	"socket-token": {
		token: string;
		expires_at: string;
		expires_in: number;
		topic: "music:public";
	};
}

function origin(): URL {
	const url = new URL(
		process.env.STRAWBERRY_URL || "https://iot.matteing.com",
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
	const url = new URL("/v1/music/" + resource, origin());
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
		headers: { Authorization: "Bearer " + key },
	});
}

type SharedRead<T> = {
	startedAt: number;
	reuseUntil: number;
	result: Promise<T>;
};

const currentReads = new Map<string, SharedRead<Current>>();
const recentReads = new Map<string, SharedRead<Recent>>();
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

// During a backend rollout an older Strawberry still serves the two individual views.
export async function readSnapshot(): Promise<Snapshot | null> {
	const response = await strawberryRequest(requestTarget("snapshot"), "GET", 5000);
	if (response.status === 404) return null;
	if (!response.ok) throw new Error("Strawberry snapshot unavailable");
	return response.json();
}

async function readSharedView<T extends { server_time: string }>(
	resource: "current" | "recent",
	reads: Map<string, SharedRead<T>>,
	reuseMs: number,
): Promise<T> {
	const target = requestTarget(resource);
	const { result, ageMs } = shareRead(reads, target, reuseMs, () =>
		readJSON<T>(target, "GET"),
	);
	const snapshot = await result;
	if (!ageMs) return snapshot;

	// The browser measures elapsed time from its own request. Include time
	// already spent on the shared read without moving the playback deadline.
	return {
		...snapshot,
		server_time: new Date(
			Date.parse(snapshot.server_time) + ageMs,
		).toISOString(),
	};
}

export function readStrawberry<K extends keyof Responses>(
	resource: K,
): Promise<Responses[K]>;
export function readStrawberry(resource: keyof Responses) {
	switch (resource) {
		case "current":
			return readSharedView(resource, currentReads, 1000);
		case "recent":
			return readSharedView(resource, recentReads, 2000);
		case "socket-token":
			return readJSON<Responses["socket-token"]>(
				requestTarget(resource),
				"POST",
			);
	}
}

export async function readArtwork(
	kind: "albumId" | "songId",
	id: string,
): Promise<ArtworkDetails> {
	const target = requestTarget(
		"artwork",
		new URLSearchParams({ [kind]: id }),
	);
	return shareRead(artworkReads, target, 0, () => fetchArtwork(target))
		.result;
}

async function fetchArtwork(target: Target): Promise<ArtworkDetails> {
	const response = await strawberryRequest(target, "GET", 15_000);
	if (response.status === 404)
		return { standard: null, hq: null, dominantColor: null };
	if (!response.ok) throw new Error("Strawberry artwork unavailable");
	const { standard, hq, dominantColor, retryable } = await response.json();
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
	const target = requestTarget("socket-token");
	const { token, expires_at, expires_in } = await readJSON<
		Responses["socket-token"]
	>(target, "POST");
	const url = new URL("/music-socket", target.url);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	return { token, expires_at, expires_in, url: url.href };
}
