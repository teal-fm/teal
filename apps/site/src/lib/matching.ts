/** Making one edit to every listen with the same details: fm.teal.site.updateMatchingPlays. */

import type { Play } from "./types";

export interface MatchingBatch {
  /** The listens updated, as AT URIs. */
  updated: string[];
  /** Left alone, as they changed or went away in the meantime. */
  skipped: number;
  /** Refused by the person's PDS. */
  failed: number;
  stopped?: "RateLimited" | "Unavailable";
  cursor?: string;
}

export interface MatchingResult {
  updated: number;
  skipped: number;
  failed: number;
  /** Why some listens weren't reached; undefined when all of them were. */
  stopped?: "RateLimited" | "Unavailable" | "Cancelled";
}

/**
 * Runs batches until none are left, one stops, or `signal` aborts. Starting
 * over is safe: updated listens no longer match, so only the rest are found.
 */
export async function updateMatching(
  next: (cursor?: string) => Promise<MatchingBatch>,
  signal: AbortSignal,
  onBatch: (batch: MatchingBatch) => void,
): Promise<MatchingResult> {
  const total: MatchingResult = { updated: 0, skipped: 0, failed: 0 };
  let cursor: string | undefined;
  do {
    if (signal.aborted) return { ...total, stopped: "Cancelled" };
    const batch = await next(cursor);
    onBatch(batch);
    total.updated += batch.updated.length;
    total.skipped += batch.skipped;
    total.failed += batch.failed;
    if (batch.stopped) return { ...total, stopped: batch.stopped };
    // A whole batch refused: the rest would be too.
    if (batch.cursor && batch.failed > 0 && batch.updated.length === 0) {
      return { ...total, stopped: "Unavailable" };
    }
    cursor = batch.cursor;
  } while (cursor);

  return total;
}

/** `play` with the details of `from`, keeping its own time, client and so on. */
export const withDetails = <T extends Play>(play: T, from: Play): T => ({
  ...play,
  trackName: from.trackName,
  trackDiscriminant: from.trackDiscriminant,
  artists: from.artists,
  artistMbIds: from.artistMbIds,
  releaseName: from.releaseName,
  releaseDiscriminant: from.releaseDiscriminant,
  recordingMbId: from.recordingMbId,
  releaseMbId: from.releaseMbId,
});

export interface Change {
  label: string;
  before?: string;
  after?: string;
}

const bare = (id?: string) => id?.replace(/^mbid:/i, "").toLowerCase() || "";

/** What an edit changes, in words. Empty when it changes nothing. */
export function changesBetween(before: Play, after: Play): Change[] {
  const changes: Change[] = [];
  const text = (label: string, a?: string, b?: string) => {
    if ((a?.trim() || "") !== (b?.trim() || "")) {
      changes.push({ label, before: a, after: b });
    }
  };
  const link = (label: string, a?: string, b?: string) => {
    if (bare(a) === bare(b)) return;
    changes.push({
      label,
      before: bare(a) ? "linked" : "not linked",
      after: !bare(b) ? "not linked" : bare(a) ? "linked to another" : "linked",
    });
  };
  text("Track", before.trackName, after.trackName);
  text("Track subtitle", before.trackDiscriminant, after.trackDiscriminant);
  text("Artists", before.artists.join(", "), after.artists.join(", "));
  text("Album", before.releaseName, after.releaseName);
  text("Album subtitle", before.releaseDiscriminant, after.releaseDiscriminant);
  link("MusicBrainz track", before.recordingMbId, after.recordingMbId);
  link("MusicBrainz album", before.releaseMbId, after.releaseMbId);
  link(
    "MusicBrainz artists",
    before.artists
      .map((_, i) => bare(before.artistMbIds?.[i]))
      .join(" ")
      .trim(),
    after.artists
      .map((_, i) => bare(after.artistMbIds?.[i]))
      .join(" ")
      .trim(),
  );

  return changes;
}
