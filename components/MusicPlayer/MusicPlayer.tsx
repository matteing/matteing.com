"use client";

import { useState, type CSSProperties } from "react";
import { newest, useMusicChannel } from "./hooks/useMusicChannel";
import useSWR from "swr";
import { motion } from "motion/react";
import { Section } from "@/components/Section";
import { catalogId } from "@/lib/apple-music/normalize";
import type {
	NowPlayingState,
	RecentlyPlayedState,
	ArtworkDetails,
} from "@/lib/apple-music/types";
import {
	POLL_INTERVAL_MS,
	RECENT_MAX_AGE_MS,
} from "@/lib/apple-music/shared.mjs";
import { SoundBars } from "./components/SoundBars";
import { AlbumArt } from "./components/AlbumArt";
import { TrackInfo } from "./components/TrackInfo";
import {
	RecentlyPlayed,
	RecentlyPlayedExpanded,
} from "./components/RecentlyPlayed";
import {
	usePlaybackProgress,
	type TimedResponse,
} from "./hooks/usePlaybackProgress";
import { shouldUseLightText } from "./utils/colors";
import styles from "./MusicPlayer.module.css";

async function request(url: string) {
	const response = await fetch(url, {
		cache: "no-store",
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok)
		throw new Error(`Music request failed (${response.status})`);
	return response;
}

async function fetchJSON<T>(url: string): Promise<T> {
	return (await request(url)).json();
}

async function fetchTimed<T>(url: string): Promise<TimedResponse<T>> {
	// Include request time conservatively so slow responses cannot extend a lease.
	const requestedAt = performance.now();
	const requestedWallTime = Date.now();
	const value = await fetchJSON<T>(url);
	return { value, requestedAt, requestedWallTime };
}

type MusicSnapshot = { current: NowPlayingState; recent: RecentlyPlayedState };

async function fetchSnapshot(
	url: string,
): Promise<TimedResponse<MusicSnapshot> | null> {
	const requestedAt = performance.now();
	const requestedWallTime = Date.now();
	const response = await request(url);
	if (response.status === 204) return null;
	return { value: await response.json(), requestedAt, requestedWallTime };
}

// Stable callbacks keep the playback clock from restarting SWR's polling timers.
function refreshSnapshot(data?: TimedResponse<MusicSnapshot> | null) {
	return data === null ? 0 : 5000;
}

function refreshArtwork(data?: ArtworkDetails) {
	return data?.retryable ? 30_000 : 0;
}

export default function MusicPlayer() {
	const { live, connected } = useMusicChannel();
	const { data: snapshot } = useSWR("/api/music/snapshot", fetchSnapshot, {
		refreshInterval: connected ? 0 : refreshSnapshot,
		dedupingInterval: 1000,
	});
	const direct = snapshot === null;
	const playback = useSWR(
		direct ? "/api/now-playing" : null,
		fetchTimed<NowPlayingState>,
		{
			refreshInterval: connected ? 0 : 5000,
			dedupingInterval: 1000,
			errorRetryInterval: 5000,
		},
	);
	const history = useSWR(
		direct ? "/api/recently-played" : null,
		fetchTimed<RecentlyPlayedState>,
		{
			refreshInterval: connected ? 0 : POLL_INTERVAL_MS,
			dedupingInterval: 1000,
			errorRetryInterval: 15_000,
		},
	);
	const current = newest(
		snapshot
			? { ...snapshot, value: snapshot.value.current }
			: playback.data,
		live?.current,
	);
	const recentResponse = newest(
		snapshot ? { ...snapshot, value: snapshot.value.recent } : history.data,
		live?.recent,
	);
	const { isPlaying, currentTime, elapsedSince } =
		usePlaybackProgress(current);
	const track = isPlaying ? current?.value.track : null;
	const spotify = (track?.id ?? recentResponse?.value.albums[0]?.id)?.startsWith("spotify:") ?? false;
	const albumId = spotify ? null : catalogId(track?.album.id);
	const artworkParams = new URLSearchParams();
	if (albumId) artworkParams.set("albumId", albumId);
	else if (track?.catalogSongId)
		artworkParams.set("songId", track.catalogSongId);
	// Colors and motion artwork load independently of playback and history.
	const { data: artwork } = useSWR(
		artworkParams.size ? `/api/music/artwork?${artworkParams}` : null,
		fetchJSON<ArtworkDetails>,
		{
			dedupingInterval: 10_000,
			refreshInterval: refreshArtwork,
			revalidateOnFocus: false,
			errorRetryInterval: 15_000,
			errorRetryCount: 3,
		},
	);
	// Only carry the palette across requests. Artwork and video stay tied to their album.
	const incomingColor = artwork?.dominantColor ?? track?.dominantColor;
	const [lastColor, setLastColor] = useState<string | null>(null);
	if (incomingColor && lastColor !== incomingColor)
		setLastColor(incomingColor);
	const color = spotify ? null : incomingColor ?? lastColor;
	const palette = color
		? ({
				"--music-card-surface": color,
				color: shouldUseLightText(color) ? "#ffffff" : "#1a1a1a",
			} as CSSProperties)
		: undefined;

	const recent = recentResponse?.value;
	const recentAge =
		recent?.fetchedAt != null
			? recent.serverTime -
				recent.fetchedAt +
				elapsedSince(recentResponse!)
			: Infinity;
	const recentUsable =
		!!recent && !recent.unavailable && recentAge < RECENT_MAX_AGE_MS;
	const albums = recentUsable ? recent.albums : [];
	if (!track && albums.length === 0) return null;

	return (
		<Section id="now-playing" title={spotify ? "Spotify" : "Apple Music"}>
			{spotify && (
				<a className="inline-flex items-center gap-2 mb-2 text-sm" href={track?.url ?? albums[0].url}
					target="_blank" rel="noopener noreferrer">
					<i aria-hidden="true" className="ri-spotify-fill text-xl" /> Open in Spotify
				</a>
			)}
			<motion.div
				layout
				className="overflow-hidden rounded-xl bg-gray-100"
				transition={{
					layout: {
						type: "spring",
						stiffness: 260,
						damping: 32,
						mass: 0.8,
					},
				}}
			>
				{track ? (
					<div
						className={`relative overflow-hidden rounded-lg ${styles.playing}`}
						style={palette}
					>
						<div className="relative flex flex-col sm:flex-row">
							{!spotify && <SoundBars />}
							<AlbumArt
								album={{
									...track.album,
									videoUrl: artwork?.standard ?? null,
									hqVideoUrl: artwork?.hq ?? null,
								}}
							/>
							<TrackInfo
								name={track.name}
								artist={track.artist}
								url={track.url}
								currentTime={currentTime}
								duration={track.durationMs}
							/>
						</div>
						{albums.length > 0 && (
							<RecentlyPlayed
								albums={albums.filter(
									(album) => album.id !== track.album.id,
								)}
								maxItems={4}
							/>
						)}
					</div>
				) : (
					<RecentlyPlayedExpanded albums={albums} />
				)}
			</motion.div>
		</Section>
	);
}
