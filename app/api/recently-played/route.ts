import {
	readStrawberry,
	usesStrawberry,
} from "@/lib/apple-music/strawberry-server";
import { recentHistory } from "@/lib/apple-music/strawberry";
import { NextResponse } from "next/server";
import { getRecentlyPlayedState } from "@/lib/apple-music/recently-played";

export const dynamic = "force-dynamic";

const headers = {
	"Cache-Control": "no-store, max-age=0",
	"CDN-Cache-Control": "no-store",
	"Vercel-CDN-Cache-Control": "no-store",
};

/** Recent history stays independent of the local now-playing sync process. */
export async function GET() {
	try {
		const state = usesStrawberry()
			? recentHistory(await readStrawberry("recent"))
			: await getRecentlyPlayedState();
		return NextResponse.json(state, { headers });
	} catch {
		return NextResponse.json(
			{ error: "Recent listens unavailable" },
			{ status: 503, headers },
		);
	}
}
