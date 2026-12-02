"use client";
import { useEffect, useState } from "react";
import type { Socket } from "phoenix";
import {
	nowPlaying,
	recentHistory,
	type Snapshot,
} from "@/lib/apple-music/strawberry";
import type {
	NowPlayingState,
	RecentlyPlayedState,
} from "@/lib/apple-music/types";
import type { TimedResponse } from "./usePlaybackProgress";

type Clock = { revision?: number; serverTime: number };
export function newest<T extends Clock>(
	a?: TimedResponse<T>,
	b?: TimedResponse<T>,
) {
	if (!a || !b) return a ?? b;
	const revision = (a.value.revision ?? -1) - (b.value.revision ?? -1);
	return (revision || a.value.serverTime - b.value.serverTime) >= 0 ? a : b;
}
type Live = {
	current: TimedResponse<NowPlayingState>;
	recent: TimedResponse<RecentlyPlayedState>;
};

export function useMusicChannel() {
	const [live, setLive] = useState<Live>();
	const [connected, setConnected] = useState(false);
	useEffect(() => {
		const abort = new AbortController();
		let socket: Socket | undefined;
		let timer: ReturnType<typeof setTimeout>;
		let retryMs = 2000;

		async function connect() {
			socket?.disconnect();
			setConnected(false);
			try {
				const requested = performance.now();
				const response = await fetch("/api/music/socket-token", {
					method: "POST",
					cache: "no-store",
					signal: abort.signal,
				});
				if (response.status === 204) return;
				if (!response.ok) throw new Error("Ticket unavailable");
				const { token, url, expires_in } = await response.json();
				const { Socket } = await import("phoenix");
				if (abort.signal.aborted) return;
				const currentSocket = new Socket(url, { authToken: token });
				socket = currentSocket;
				const started = () => ({
					requestedAt: performance.now(),
					requestedWallTime: Date.now(),
				});
				let joinedAt = started();
				currentSocket.onOpen(() => {
					joinedAt = started();
				});
				currentSocket.onClose(() => {
					if (!abort.signal.aborted && socket === currentSocket)
						setConnected(false);
				});
				const channel = currentSocket.channel("music:public", {});
				function accept(snapshot: Snapshot, received = started()) {
					if (abort.signal.aborted || socket !== currentSocket)
						return;
					const current = {
						value: nowPlaying(snapshot.current),
						...received,
					};
					const recent = {
						value: recentHistory(snapshot.recent),
						...received,
					};
					setLive((prev) =>
						newest(prev?.current, current) === current
							? { current, recent }
							: prev,
					);
				}
				channel.on("snapshot", (snapshot: Snapshot) =>
					accept(snapshot),
				);
				channel.onError(() => {
					if (!abort.signal.aborted && socket === currentSocket)
						setConnected(false);
				});
				channel.join().receive("ok", (snapshot: Snapshot) => {
					if (abort.signal.aborted || socket !== currentSocket)
						return;
					accept(snapshot, joinedAt);
					setConnected(true);
				});
				currentSocket.connect();
				retryMs = 2000;
				// Fetch a new ticket before the transport's lease ends. Rejoins receive a full snapshot.
				timer = setTimeout(
					connect,
					Math.max(
						1000,
						expires_in * 1000 -
							(performance.now() - requested) -
							10000,
					),
				);
			} catch {
				if (!abort.signal.aborted) {
					timer = setTimeout(connect, retryMs);
					retryMs = Math.min(30000, retryMs * 2);
				}
			}
		}
		void connect();
		return () => {
			abort.abort();
			clearTimeout(timer);
			socket?.disconnect();
		};
	}, []);
	return { live, connected };
}
