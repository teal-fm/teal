/** Making one edit to every listen with the same details: fm.teal.site.updateMatchingPlays. */

import type { Play } from "./types";

type Stop = "RateLimited" | "Unavailable" | "Cancelled";

/** What became of each listen in a batch, by AT URI. */
export interface MatchingBatch {
  updated: string[];
  /** Left alone, as they changed or went away in the meantime. */
  skipped: string[];
  /** Refused by the person's PDS. */
  failed: string[];
  stopped?: Exclude<Stop, "Cancelled">;
  cursor?: string;
}

export type Outcomes = Map<string, "updated" | "skipped" | "failed">;

export const tally = (outcomes: Outcomes) => {
  const total = { updated: 0, skipped: 0, failed: 0 };
  for (const outcome of outcomes.values()) total[outcome]++;
  return total;
};

/**
 * Runs batches until none are left, one stops, or `signal` aborts, noting what
 * became of each listen in `outcomes`. Resolves to why it stopped early, if it
 * did. Starting over with the same `outcomes` is safe: updated listens no
 * longer match, so only the rest are found.
 */
export async function updateMatching(
  next: (cursor?: string) => Promise<MatchingBatch>,
  signal: AbortSignal,
  outcomes: Outcomes,
  onBatch: (batch: MatchingBatch) => void,
): Promise<Stop | undefined> {
  const failedBefore = new Set(
    [...outcomes].filter(([, was]) => was === "failed").map(([uri]) => uri),
  );
  let cursor: string | undefined;
  do {
    const batch = await next(cursor);
    for (const outcome of ["updated", "skipped", "failed"] as const) {
      for (const uri of batch[outcome]) {
        outcomes.set(uri, outcome);
        failedBefore.delete(uri);
      }
    }
    onBatch(batch);
    if (batch.stopped) return batch.stopped;
    if (batch.cursor && signal.aborted) return "Cancelled";
    // A whole batch refused: the rest would be too.
    if (batch.cursor && batch.failed.length > 0 && batch.updated.length === 0) {
      return "Unavailable";
    }
    cursor = batch.cursor;
  } while (cursor);
  // Everything that still matches was tried, so these have changed since.
  for (const uri of failedBefore) outcomes.set(uri, "skipped");

  return signal.aborted ? "Cancelled" : undefined;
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

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((item, i) => item.trim() === b[i].trim());

/** Which artist has which ID, as text to compare. Unlinked ones at the end don't count. */
const artistLinks = ({ artists, artistMbIds }: Play) =>
  artists
    .map((_, i) => bare(artistMbIds?.[i]))
    .join(",")
    .replace(/,+$/, "");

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
  if (!sameList(before.artists, after.artists)) {
    // "A, B" can be one artist or two, so say which when that's all that differs.
    const quote = before.artists.join(", ") === after.artists.join(", ");
    const names = (artists: string[]) =>
      artists.map((name) => (quote ? `“${name}”` : name)).join(", ");
    changes.push({
      label: "Artists",
      before: names(before.artists),
      after: names(after.artists),
    });
  }
  text("Album", before.releaseName, after.releaseName);
  text("Album subtitle", before.releaseDiscriminant, after.releaseDiscriminant);
  link("MusicBrainz track", before.recordingMbId, after.recordingMbId);
  link("MusicBrainz album", before.releaseMbId, after.releaseMbId);
  link("MusicBrainz artists", artistLinks(before), artistLinks(after));

  return changes;
}
