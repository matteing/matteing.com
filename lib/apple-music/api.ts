import { AM_DEV_TOKEN, AM_USER_TOKEN } from "../config";
import { RECENT_TRACKS_URL, REQUEST_TIMEOUT_MS } from "./shared.mjs";

/**
 * Builds the authentication headers required for Apple Music API requests.
 *
 * @returns Headers object with Bearer token and Music-User-Token, or null if tokens are missing
 */
const getHeaders = (): HeadersInit | null => {
	if (!AM_USER_TOKEN || !AM_DEV_TOKEN) {
		return null;
	}
	return {
		Authorization: `Bearer ${AM_DEV_TOKEN}`,
		"Music-User-Token": AM_USER_TOKEN,
	};
};

/**
 * Fetches the user's recently played tracks from Apple Music.
 *
 * @returns The Apple Music response
 */
export const getRecentTracks = async (): Promise<Response> => {
	const headers = getHeaders();
	if (!headers) {
		throw new Error(
			"Apple Music authentication is unavailable. Configure AM_DEV_TOKEN and AM_USER_TOKEN.",
		);
	}
	return fetch(RECENT_TRACKS_URL, {
		method: "GET",
		headers,
		cache: "no-store",
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
};
