import {
	readSnapshot,
	usesStrawberry,
} from "@/lib/apple-music/strawberry-server";
import { nowPlaying, recentHistory } from "@/lib/apple-music/strawberry";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
	if (!usesStrawberry()) return new Response(null, { status: 204, headers });
	try {
		const snapshot = await readSnapshot();
		if (!snapshot) return new Response(null, { status: 204, headers });
		return Response.json(
			{
				current: nowPlaying(snapshot.current),
				recent: recentHistory(snapshot.recent),
			},
			{ headers },
		);
	} catch {
		return Response.json(
			{ error: "Music snapshot unavailable" },
			{ status: 503, headers },
		);
	}
}
