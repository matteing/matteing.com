import {
	socketTicket,
	usesStrawberry,
} from "@/lib/apple-music/strawberry-server";

const headers = { "Cache-Control": "no-store" };
export async function POST(request: Request) {
	if (!usesStrawberry()) return new Response(null, { status: 204, headers });
	// Fetch Metadata preserves the browser’s origin decision behind a reverse proxy.
	const site = request.headers.get("sec-fetch-site");
	const sameOrigin = site
		? site === "same-origin"
		: request.headers.get("origin") === new URL(request.url).origin;
	if (!sameOrigin) return new Response(null, { status: 403, headers });
	try {
		return Response.json(await socketTicket(), { headers });
	} catch {
		return Response.json(
			{ error: "Music connection unavailable" },
			{ status: 503, headers },
		);
	}
}
