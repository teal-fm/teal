import type { PlayView } from "@teal/lexicons/src/fm/teal/feed/defs";
import type { HistoryFilter } from "./api";
import { PLAY_COLLECTION, type EditablePlayRecord } from "./playRecords";

export type LibraryPlay = PlayView & Required<Pick<PlayView, "uri" | "cid" | "rkey">>;

export function isEditablePlay(play: PlayView, did: string): play is LibraryPlay {
  return (
    !!play.cid &&
    play.authorDid === did &&
    !!play.rkey &&
    /^[a-zA-Z0-9._~:-]+$/.test(play.rkey) &&
    ![".", ".."].includes(play.rkey) &&
    play.uri === `at://${did}/${PLAY_COLLECTION}/${play.rkey}`
  );
}

/** Apply the index filters to pending local changes too. */
export function inLibrary(play: PlayView, filter: HistoryFilter) {
  if (filter.linked && String(!!play.recordingMbId) !== filter.linked) return false;
  const term = filter.q?.trim().toLowerCase();

  return (
    !term ||
    [play.trackName, play.releaseName, ...play.artists.map((a) => a.artistName)].some((text) => text?.toLowerCase().includes(term))
  );
}

/** Keep editions and already disambiguated recordings separate when matching repeats. */
export function recordingGroups(plays: readonly LibraryPlay[]) {
  const groups = new Map<string, LibraryPlay[]>();

  for (const play of plays) {
    const key = JSON.stringify([
      play.recordingMbId,
      play.trackName,
      play.releaseMbId,
      play.releaseName,
      play.artists.map((artist) => [artist.artistName, artist.artistMbId]),
    ]).toLowerCase();

    const group = groups.get(key);

    if (group) group.push(play);
    else groups.set(key, [play]);
  }

  return [...groups.values()];
}

/** Copy only identity fields. The service, timestamps, source URL and extension fields belong to the original listen. */
export function linkRecording(current: EditablePlayRecord, match: PlayView): EditablePlayRecord {
  if (!match.recordingMbId || !match.trackName || !match.artists.length) throw new Error("Incomplete recording.");

  const linked: EditablePlayRecord = {
    ...current,
    trackName: match.trackName,
    recordingMbId: match.recordingMbId,
    // A recording ID is not a release-track ID.
    trackMbId: undefined,
    trackDiscriminant: undefined,
    artists: match.artists,
    artistNames: undefined,
    artistMbIds: undefined,
    isrc: match.isrc,
    duration: current.duration ?? match.duration,
  };

  if (match.releaseMbId && match.releaseName) {
    linked.releaseName = match.releaseName;
    linked.releaseMbId = match.releaseMbId;
    linked.releaseDiscriminant = undefined;
  }

  return linked;
}
