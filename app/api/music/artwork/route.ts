import { appleUrl, catalogId } from "@/lib/apple-music/normalize";
import { readArtwork } from "@/lib/apple-music/strawberry-server";

import type { ArtworkDetails } from "@/lib/apple-music/types";

export const dynamic = "force-dynamic";

const empty: ArtworkDetails = { standard: null, hq: null, dominantColor: null };

export async function GET(request: Request) {
	const params = new URL(request.url).searchParams;
	const album = params.get("albumId");
	const song = params.get("songId");
	const cover = params.get("coverUrl");
	const albumId = catalogId(album);
	const songId = catalogId(song);
	// Older player tabs may include the cover URL. Only catalog IDs go upstream.
	if (
		(album !== null && !albumId) ||
		(song !== null && !songId) ||
		(cover !== null && !appleUrl(cover, true)) ||
		(!albumId && !songId && !cover)
	)
		return Response.json(
			{ error: "Invalid artwork request" },
			{ status: 400, headers: { "Cache-Control": "no-store" } },
		);

	try {
		const details = albumId
			? await readArtwork("albumId", albumId)
			: songId
				? await readArtwork("songId", songId)
				: empty;
		return Response.json(details, {
			headers: {
				"Cache-Control": details.retryable
					? "no-store"
					: "public, max-age=3600, s-maxage=86400",
			},
		});
	} catch {
		return Response.json(
			{ ...empty, retryable: true },
			{ status: 503, headers: { "Cache-Control": "no-store" } },
		);
	}
}
