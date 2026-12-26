import { mbid } from "./format.ts";
import { parseAtUri } from "./records.ts";
import type { Play } from "./types.ts";

export interface ScanPage {
  scanned: number;
  plays: Play[];
  cursor?: string;
}

interface Group {
  newest: number;
  recording?: string;
  plays: Play[];
}

function normalize(text: string) {
  return text.normalize().trim().replace(/\s+/g, " ").toLowerCase();
}

function credits(play: Play) {
  if (!play.artists.length || !play.trackName.trim()) return undefined;
  return JSON.stringify([
    normalize(play.trackName),
    normalize(play.trackDiscriminant ?? ""),
    ...play.artists.map(normalize),
  ]);
}

/** scanPlays returns time neighbours newest first. Anchor each group to
 * its first play so a chain of short gaps can't swallow a later replay. */
export async function scanDuplicates(
  did: string,
  fetchPage: (cursor?: string) => Promise<ScanPage>,
  onProgress: (scanned: number) => void,
  signal: AbortSignal,
) {
  const groups: Group[] = [];
  const byRecording = new Map<string, Group>();
  const byCredits = new Map<string, Group>();
  const seen = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let scanned = 0;
  do {
    signal.throwIfAborted();
    const page = await fetchPage(cursor);
    signal.throwIfAborted();
    if (!Number.isSafeInteger(page.scanned) || page.scanned < page.plays.length)
      throw new Error("Invalid scan page");
    for (const play of page.plays) {
      const { rkey } = parseAtUri(play.uri);
      if (play.did !== did || !play.uri.startsWith(`at://${did}/`) || !rkey)
        throw new Error("Unexpected play in scan");
      if (seen.has(rkey)) continue;
      seen.add(rkey);

      const time = Date.parse(play.playedTime ?? "");
      if (!Number.isFinite(time)) continue;
      const recording = mbid(play.recordingMbId);
      const names = credits(play);
      if (!recording && !names) continue;

      const recent = (group?: Group) =>
        group && group.newest - time <= 5000 ? group : undefined;
      let group = recording ? recent(byRecording.get(recording)) : undefined;
      if (!group && names) {
        const match = recent(byCredits.get(names));
        if (!recording || !match?.recording || match.recording === recording)
          group = match;
      }
      if (!group) {
        group = { newest: time, plays: [] };
        groups.push(group);
      }
      group.plays.push(play);
      if (recording) {
        group.recording = recording;
        byRecording.set(recording, group);
      }
      if (names) byCredits.set(names, group);
    }
    scanned += page.scanned;
    onProgress(scanned);
    cursor = page.cursor;
    if (cursor) {
      if (!page.scanned || cursors.has(cursor))
        throw new Error("Scan pagination stalled");
      cursors.add(cursor);
    }
  } while (cursor);

  const matches = groups.filter((group) => group.plays.length > 1);
  return {
    scanned,
    groups: matches.map((group) => group.plays),
    extras: matches.reduce((sum, group) => sum + group.plays.length - 1, 0),
  };
}
