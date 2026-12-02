/**
 * Types for Apple Music API integration
 */

// =============================================================================
// Base Entity Types
// =============================================================================

/**
 * Base entity that all Apple Music items share.
 */
export interface Entity {
	id: string;
	name: string;
	url: string;
}

// =============================================================================
// Display Types (transformed for frontend consumption)
// =============================================================================

/**
 * Album data formatted for display.
 */
export interface Album extends Entity {
	artist: string;
	coverUrl: string;
	hqCoverUrl: string;
	videoUrl: string | null;
	hqVideoUrl: string | null;
	previewUrl: string | null;
}

/**
 * Track data formatted for display.
 */
export interface Track extends Entity {
	/** Catalog song ID for optional artwork lookup, including library songs. */
	catalogSongId?: string;
	artist: string;
	album: Album;
	blurDataUrl: string;
	previewUrl: string | null;
	dominantColor: string | null;
	durationMs: number;
}

/**
 * Now playing state returned by the API.
 */
export interface NowPlayingState {
 revision?: number;
	track: Track | null;
	isPlaying: boolean;
	/** Inferred from history detection, never an actual playback timestamp. */
	estimatedStartedAt: number | null;
	expiresAt: number | null;
	serverTime: number;
}

export interface RecentlyPlayedState {
	latestTrack?: Pick<Track, "name" | "artist">;
 revision?: number;
	albums: Album[];
	fetchedAt: number | null;
	stale: boolean;
	unavailable: boolean;
	serverTime: number;
}

// =============================================================================
// Internal/Utility Types
// =============================================================================

/**
 * Video URLs at different quality levels for animated artwork display.
 */
export interface VideoUrls {
	/** Standard quality (~480-640px) - suitable for thumbnails and small displays */
	standard: string | null;
	/** High quality (highest available) - suitable for expanded/fullscreen views */
	hq: string | null;
}

/** Optional artwork decoration loaded independently of playback updates. */
export interface ArtworkDetails extends VideoUrls {
	dominantColor: string | null;
	/** One requested decoration failed temporarily and should be retried. */
	retryable?: boolean;
}
