/** Adding listens by hand: when each track was played, and saving them. */

import type { MbTrack, MbTracklist } from "./musicbrainz.ts";

/** Stands in for a track's missing length when working out times; never saved. */
export const UNKNOWN_LENGTH = 180_000;

/** createPlays takes 20 at most; fewer keeps each request short. */
const BATCH = 10;

/** What fm.teal.site.createPlays takes for each listen. */
export interface ManualListen {
  trackName: string;
  playedTime: string;
  duration?: number;
  artists: { name: string; mbid: string }[];
  releaseName: string;
  trackMbId: string;
  recordingMbId: string;
  releaseMbId: string;
  isrc?: string;
}

/**
 * When each track began (Unix ms), played back to back: either from `at`, or
 * so that the last one ended then.
 */
export function startTimes(
  tracks: Pick<MbTrack, "length">[],
  mode: "started" | "finished",
  at: number,
): number[] {
  const lengths = tracks.map((track) => track.length ?? UNKNOWN_LENGTH);
  let time =
    mode === "started" ? at : at - lengths.reduce((sum, n) => sum + n, 0);

  return lengths.map((length) => {
    const start = time;
    time += length;
    return start;
  });
}

/** Play records cap names at 256 bytes, which box sets of classical music pass. */
export function clip(name: string, limit = 256) {
  const size = (text: string) => new TextEncoder().encode(text).length;
  if (size(name) <= limit) return name;
  let clipped = "";
  for (const char of name) {
    if (size(clipped + char) > limit - size("…")) break;
    clipped += char;
  }

  return `${clipped.trimEnd()}…`;
}

export function listenOf(
  album: Pick<MbTracklist, "id" | "name">,
  track: MbTrack,
  start: number,
): ManualListen {
  return {
    trackName: clip(track.name),
    playedTime: new Date(start).toISOString(),
    duration: track.length
      ? Math.max(1, Math.floor(track.length / 1000))
      : undefined,
    artists: track.artists
      .slice(0, 32)
      .map((artist) => ({ name: clip(artist.name), mbid: artist.id })),
    releaseName: clip(album.name),
    trackMbId: track.id,
    recordingMbId: track.recordingId,
    releaseMbId: album.id,
    isrc: /^[a-z0-9]{12}$/i.test(track.isrc ?? "") ? track.isrc : undefined,
  };
}

/**
 * Saves listens in order, a batch at a time, stopping at the first failure.
 * `onSaved` gets how many are certain to be saved so far. Returns why it
 * stopped, or undefined once they're all saved. Sending a listen again is
 * harmless, so a retry can start from the last count.
 */
export async function saveListens(
  listens: ManualListen[],
  saved: number,
  call: (input: {
    listens: ManualListen[];
  }) => Promise<{ saved: number; message?: string }>,
  onSaved: (saved: number) => void,
): Promise<string | undefined> {
  while (saved < listens.length) {
    const batch = listens.slice(saved, saved + BATCH);
    try {
      const result = await call({ listens: batch });
      saved += result.saved;
      onSaved(saved);
      if (result.saved < batch.length)
        return result.message ?? "The rest didn't go through.";
    } catch (cause) {
      // fetch throws a TypeError when it can't reach the server.
      return cause instanceof Error && !(cause instanceof TypeError)
        ? cause.message
        : "Couldn't reach teal.fm.";
    }
  }

  return undefined;
}
