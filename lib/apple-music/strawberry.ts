// Strawberry's public snapshot uses ISO timestamps. The player uses milliseconds.
import { normalizeTrack, recentAlbumsFromTracks } from "./normalize";
import type { NowPlayingState, RecentlyPlayedState } from "./types";

interface MusicTrack {
	id: string;
	type: string;
	name: string;
	artist: string;
	album?: string | null;
	album_artist?: string | null;
	album_id?: string | null;
	album_url?: string | null;
	catalog_id?: string | null;
	duration_ms?: number | null;
	url?: string | null;
	artwork_url?: string | null;
	artwork_color?: string | null;
	preview_url?: string | null;
}

interface SnapshotInfo {
	revision: number;
	server_time: string;
	last_success_at: string | null;
}

export interface Current extends SnapshotInfo {
	playback: {
		track: MusicTrack;
		estimated_started_at: string;
		expires_at: string;
	} | null;
}

export interface Recent extends SnapshotInfo {
	tracks: MusicTrack[];
	stale: boolean;
	unavailable: boolean;
}

export interface Snapshot {
	current: Current;
	recent: Recent;
}

function timestamp(value: string) {
	const result = Date.parse(value);
	if (!Number.isFinite(result))
		throw new Error("Invalid Strawberry timestamp");
	return result;
}

function track(row: MusicTrack) {
	// Pass both sources through the same URL, artwork and catalog-ID validation.
	const result = normalizeTrack({
		id: row.id,
		type: row.type,
		attributes: {
			name: row.name,
			artistName: row.artist,
			albumName: row.album,
			url: row.url,
			durationInMillis: row.duration_ms,
			playParams: { catalogId: row.catalog_id },
			artwork: { url: row.artwork_url, bgColor: row.artwork_color },
			previews: [{ url: row.preview_url }],
		},
		relationships: {
			albums: {
				data: row.album_id
					? [
							{
								type: "albums",
								id: row.album_id,
								attributes: {
									name: row.album,
									artistName: row.album_artist,
									url: row.album_url,
								},
							},
						]
					: [],
			},
		},
	});
	if (!result) throw new Error("Invalid Strawberry track");
	return result;
}

export function nowPlaying(snapshot: Current): NowPlayingState {
	const { playback } = snapshot;
	return {
		track: playback ? track(playback.track) : null,
		isPlaying: !!playback,
		estimatedStartedAt: playback
			? timestamp(playback.estimated_started_at)
			: null,
		expiresAt: playback ? timestamp(playback.expires_at) : null,
		revision: snapshot.revision,
		serverTime: timestamp(snapshot.server_time),
	};
}

export function recentHistory(snapshot: Recent): RecentlyPlayedState {
	const tracks = snapshot.tracks.map(track);
	const [latest] = tracks;
	return {
		albums: recentAlbumsFromTracks(tracks),
		...(latest && {
			latestTrack: { name: latest.name, artist: latest.artist },
		}),
		fetchedAt: snapshot.last_success_at
			? timestamp(snapshot.last_success_at)
			: null,
		stale: snapshot.stale,
		unavailable: snapshot.unavailable,
		revision: snapshot.revision,
		serverTime: timestamp(snapshot.server_time),
	};
}
