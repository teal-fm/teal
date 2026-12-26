import { mbid } from "./format.ts";
import { parseAtUri } from "./records.ts";
import type { Play } from "./types.ts";

const labels = {
  recordingMbId: "Recording ID",
  releaseMbId: "Release ID",
  isrc: "ISRC",
  duration: "Duration",
};
type Field = keyof typeof labels;
interface Detail {
  field: Field;
  source: string;
  label: string;
  value: string;
}

export interface Cleanup {
  keep: Play;
  remove: Play[];
  fill: Detail[];
}

function detailValue(play: Play, field: Field) {
  if (field === "duration") {
    const n = play.duration;
    return n && Number.isInteger(n) && n > 0 && n <= 86400
      ? `${n}s`
      : undefined;
  }
  if (field === "isrc")
    return /^[a-z0-9]{12}$/i.test(play.isrc ?? "")
      ? play.isrc?.toUpperCase()
      : undefined;
  return mbid(play[field]);
}

/** Prefer the most complete record. Ties keep the earliest playback time. */
export function suggestedKeeper(plays: Play[]) {
  function score(play: Play) {
    return [
      mbid(play.recordingMbId),
      mbid(play.releaseMbId),
      play.isrc,
      play.duration,
      play.releaseName,
      play.musicService,
      play.artists.length,
    ].filter(Boolean).length;
  }
  return plays.reduce((best, play) =>
    score(play) >= score(best) ? play : best,
  );
}

/** Only propose missing fields with a single agreed value. A release ID
 * belongs to the same album and edition, even when the recording matches. */
export function planGroup(plays: Play[], keep: Play): Cleanup {
  const remove = plays.filter((play) => play.uri !== keep.uri);
  const fill: Detail[] = [];
  for (const field of Object.keys(labels) as Field[]) {
    if (keep[field] !== undefined) continue;
    const donors = remove.filter(
      (play) =>
        play[field] !== undefined &&
        (field !== "releaseMbId" ||
          (keep.releaseName &&
            play.releaseName === keep.releaseName &&
            play.releaseDiscriminant === keep.releaseDiscriminant)),
    );
    const source = donors[0];
    if (!source) continue;
    const value = detailValue(source, field);
    if (value && donors.every((play) => detailValue(play, field) === value))
      fill.push({ field, source: source.uri, label: labels[field], value });
  }
  return { keep, remove, fill };
}

interface Snapshot {
  uri: string;
  cid: string;
  twinCid?: string;
}
interface Batch {
  keep: Snapshot;
  remove: Snapshot[];
  fill: Pick<Detail, "field" | "source">[];
}
export interface MergeReply {
  cid: string;
  removed: number;
}

/** Validate the whole selection before sending anything. Never retry a write
 * on a lost response. A new scan will pick up any remaining copies. */
export async function applyCleanup(
  did: string,
  plans: Cleanup[],
  merge: boolean,
  send: (batch: Batch) => Promise<MergeReply>,
  onProgress: (removed: number) => void,
  signal: AbortSignal,
) {
  const seen = new Set<string>();
  function snapshot({ uri, cid, twinCid }: Play): Snapshot {
    const { rkey, collection } = parseAtUri(uri);
    if (
      !cid ||
      !rkey ||
      seen.has(rkey) ||
      uri !== `at://${did}/${collection}/${rkey}` ||
      !["fm.teal.feed.play", "fm.teal.alpha.feed.play"].includes(collection)
    )
      throw new Error("Invalid or outdated scan");
    seen.add(rkey);
    return { uri, cid, twinCid };
  }
  const groups = plans.map(({ keep, remove, fill }) => {
    const details = merge
      ? fill.map(({ field, source }) => ({ field, source }))
      : [];
    // All donors (at most four) must be available in the first batch.
    const donors = new Set(details.map((detail) => detail.source));
    const copies = remove
      .map(snapshot)
      .sort((a, b) => Number(donors.has(b.uri)) - Number(donors.has(a.uri)));
    return { keep: snapshot(keep), copies, details };
  });

  let removed = 0;
  for (const { keep, copies, details } of groups) {
    for (let i = 0; i < copies.length; i += 10) {
      signal.throwIfAborted();
      const remove = copies.slice(i, i + 10);
      const reply = await send({
        keep: { ...keep },
        remove,
        fill: i === 0 ? details : [],
      });
      if (reply.removed !== remove.length || !reply.cid)
        throw new Error("Incomplete cleanup");
      keep.cid = reply.cid;
      removed += reply.removed;
      onProgress(removed);
    }
  }
}
