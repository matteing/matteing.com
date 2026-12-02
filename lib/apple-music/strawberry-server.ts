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

async function strawberryRequest(resource: string, params?: URLSearchParams) {
	const key = process.env.STRAWBERRY_MUSIC_KEY;
	if (!key) throw new Error("Missing Strawberry website key");
	const url = new URL("/v1/music/" + resource, origin());
	if (params) url.search = params.toString();
	return fetch(url, {
		method: resource === "socket-token" ? "POST" : "GET",
		redirect: "error",
		cache: "no-store",
		signal: AbortSignal.timeout(resource === "artwork" ? 15_000 : 5000),
		headers: { Authorization: "Bearer " + key },
	});
}

export async function readStrawberry<K extends keyof Responses>(
	resource: K,
): Promise<Responses[K]> {
	const response = await strawberryRequest(resource);
	if (!response.ok) throw new Error("Strawberry music unavailable");
	return response.json();
}

// During a backend rollout an older Strawberry still serves the two individual views.
export async function readSnapshot(): Promise<Snapshot | null> {
	const response = await strawberryRequest("snapshot");
	if (response.status === 404) return null;
	if (!response.ok) throw new Error("Strawberry snapshot unavailable");
	return response.json();
}

export async function readArtwork(
	kind: "albumId" | "songId",
	id: string,
): Promise<ArtworkDetails> {
	const response = await strawberryRequest(
		"artwork",
		new URLSearchParams({ [kind]: id }),
	);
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
	const { token, expires_at, expires_in } =
		await readStrawberry("socket-token");
	const url = new URL("/music-socket", origin());
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	return { token, expires_at, expires_in, url: url.href };
}
