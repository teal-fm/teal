import assert from "node:assert/strict";
import { test } from "node:test";

import {
  changesBetween,
  tally,
  updateMatching,
  withDetails,
  type MatchingBatch,
  type Outcomes,
} from "../src/lib/matching.ts";
import type { Play } from "../src/lib/types.ts";

const batch = (over: Partial<MatchingBatch>): MatchingBatch => ({
  updated: [],
  skipped: [],
  failed: [],
  ...over,
});

const live = new AbortController().signal;

/** Answers each call with the next batch, noting the cursors it was sent. */
function server(batches: MatchingBatch[]) {
  const cursors: (string | undefined)[] = [];
  return {
    cursors,
    next: async (cursor?: string) => {
      cursors.push(cursor);
      return batches[cursors.length - 1];
    },
  };
}

test("follows the cursor and notes what became of every listen", async () => {
  const { next, cursors } = server([
    batch({ updated: ["a", "b"], cursor: "b" }),
    batch({ skipped: ["c", "d"], cursor: "d" }),
    batch({ updated: ["e"], failed: ["f"] }),
  ]);
  const outcomes: Outcomes = new Map();

  assert.equal(await updateMatching(next, live, outcomes, () => {}), undefined);
  assert.deepEqual(cursors, [undefined, "b", "d"]);
  assert.deepEqual(tally(outcomes), { updated: 3, skipped: 2, failed: 1 });
});

test("stops on a rate limit or a refused batch, and carries on from there", async () => {
  const outcomes: Outcomes = new Map();
  const limited = server([
    batch({ updated: ["a"], skipped: ["b"], failed: ["c", "d"], cursor: "d" }),
    batch({ updated: ["e"], stopped: "RateLimited" }),
  ]);
  assert.equal(
    await updateMatching(limited.next, live, outcomes, () => {}),
    "RateLimited",
  );
  assert.deepEqual(tally(outcomes), { updated: 2, skipped: 1, failed: 2 });

  // Stopped before reaching c and d, so they still count as failed.
  const limitedAgain = server([batch({ stopped: "RateLimited" })]);
  await updateMatching(limitedAgain.next, live, outcomes, () => {});
  assert.deepEqual(tally(outcomes), { updated: 2, skipped: 1, failed: 2 });

  // c works this time; b and d aren't found any more.
  const again = server([batch({ updated: ["c", "f"] })]);
  await updateMatching(again.next, live, outcomes, () => {});
  assert.deepEqual(tally(outcomes), { updated: 4, skipped: 2, failed: 0 });

  const refused = server([batch({ failed: ["a"], cursor: "a" })]);
  assert.equal(
    await updateMatching(refused.next, live, new Map(), () => {}),
    "Unavailable",
  );
});

test("a cancel counts even during the last batch", async () => {
  const controller = new AbortController();
  const { next } = server([batch({ updated: ["a"] })]);
  const outcomes: Outcomes = new Map([["gone", "failed"]]);

  assert.equal(
    await updateMatching(next, controller.signal, outcomes, () =>
      controller.abort(),
    ),
    "Cancelled",
  );
  assert.deepEqual(tally(outcomes), { updated: 1, skipped: 1, failed: 0 });
});

test("other listens take the new details and keep the rest", () => {
  const other = {
    uri: "at://did:plc:a/fm.teal.feed.play/b",
    did: "did:plc:a",
    trackName: "Karma Polce",
    trackDiscriminant: "Live",
    artists: ["Radiohead"],
    isrc: "GBAYE9700096",
    playedTime: "2026-01-01T00:00:00.000Z",
    client: "scrobbler/1",
  };
  const next = {
    ...other,
    uri: "at://did:plc:a/fm.teal.feed.play/a",
    trackName: "Karma Police",
    trackDiscriminant: undefined,
    playedTime: "2026-02-02T00:00:00.000Z",
    client: "scrobbler/2",
  };

  assert.deepEqual(withDetails(other, next), {
    ...other,
    trackName: "Karma Police",
    trackDiscriminant: undefined,
    artistMbIds: undefined,
    releaseName: undefined,
    releaseDiscriminant: undefined,
    recordingMbId: undefined,
    releaseMbId: undefined,
  });
  assert.deepEqual(changesBetween(other, next), [
    { label: "Track", before: "Karma Polce", after: "Karma Police" },
    { label: "Track subtitle", before: "Live", after: undefined },
  ]);
  // The same ID written another way isn't a change.
  const id = "a74b1b7f-71a5-4011-9441-d0b5e4122711";
  assert.deepEqual(
    changesBetween(
      { ...other, recordingMbId: id.toUpperCase() },
      { ...other, recordingMbId: `mbid:${id}` },
    ),
    [],
  );
});

test("notices an artist credit being split, merged or relinked", () => {
  const play: Play = {
    uri: "at://did:plc:a/fm.teal.feed.play/1",
    did: "did:plc:a",
    trackName: "The Boxer",
    artists: ["Simon, Garfunkel"],
  };
  const split = { ...play, artists: ["Simon", "Garfunkel"] };
  const one = "“Simon, Garfunkel”";
  const two = "“Simon”, “Garfunkel”";
  assert.deepEqual(changesBetween(play, split), [
    { label: "Artists", before: one, after: two },
  ]);
  assert.deepEqual(changesBetween(split, play), [
    { label: "Artists", before: two, after: one },
  ]);
  const id = "mbid:a74b1b7f-71a5-4011-9441-d0b5e4122711";
  assert.deepEqual(
    changesBetween(
      { ...split, artistMbIds: [id, ""] },
      { ...split, artistMbIds: ["", id] },
    ).map((change) => change.label),
    ["MusicBrainz artists"],
  );
  // Adding an unlinked artist doesn't change what's linked.
  assert.deepEqual(
    changesBetween(
      { ...play, artists: ["Simon"], artistMbIds: [id] },
      { ...split, artistMbIds: [id, ""] },
    ),
    [{ label: "Artists", before: "Simon", after: "Simon, Garfunkel" }],
  );
});
