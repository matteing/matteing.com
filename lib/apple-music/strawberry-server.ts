import "server-only";
import type { Current, Recent } from "./strawberry";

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

export async function readStrawberry<K extends keyof Responses>(
	resource: K,
): Promise<Responses[K]> {
	const key = process.env.STRAWBERRY_MUSIC_KEY;
	if (!key) throw new Error("Missing Strawberry website key");
	const response = await fetch(new URL("/v1/music/" + resource, origin()), {
		method: resource === "socket-token" ? "POST" : "GET",
		redirect: "error",
		cache: "no-store",
		signal: AbortSignal.timeout(5000),
		headers: { Authorization: "Bearer " + key },
	});
	if (!response.ok) throw new Error("Strawberry music unavailable");
	return response.json();
}

export async function socketTicket() {
	const { token, expires_at, expires_in } =
		await readStrawberry("socket-token");
	const url = new URL("/music-socket", origin());
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	return { token, expires_at, expires_in, url: url.href };
}
