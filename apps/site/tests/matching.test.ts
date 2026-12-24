import assert from "node:assert/strict";
import { test } from "node:test";

import {
  changesBetween,
  updateMatching,
  withDetails,
  type MatchingBatch,
} from "../src/lib/matching.ts";

const batch = (over: Partial<MatchingBatch>): MatchingBatch => ({
  updated: [],
  skipped: 0,
  failed: 0,
  ...over,
});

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

test("follows the cursor and adds every batch up", async () => {
  const { next, cursors } = server([
    batch({ updated: ["a", "b"], cursor: "b" }),
    batch({ skipped: 2, cursor: "d" }),
    batch({ updated: ["e"], failed: 1 }),
  ]);
  const seen: string[] = [];
  const result = await updateMatching(
    next,
    new AbortController().signal,
    ({ updated }) => seen.push(...updated),
  );

  assert.deepEqual(cursors, [undefined, "b", "d"]);
  assert.deepEqual(seen, ["a", "b", "e"]);
  assert.deepEqual(result, { updated: 3, skipped: 2, failed: 1 });
});

test("stops on a rate limit, a refused batch or a cancel, keeping the tally", async () => {
  const signal = new AbortController().signal;
  const limited = server([
    batch({ updated: ["a"], cursor: "a" }),
    batch({ updated: ["b"], stopped: "RateLimited" }),
  ]);
  assert.deepEqual(await updateMatching(limited.next, signal, () => {}), {
    updated: 2,
    skipped: 0,
    failed: 0,
    stopped: "RateLimited",
  });

  const refused = server([batch({ failed: 25, cursor: "a" })]);
  assert.equal(
    (await updateMatching(refused.next, signal, () => {})).stopped,
    "Unavailable",
  );

  const controller = new AbortController();
  const cancelled = server([batch({ updated: ["a"], cursor: "a" })]);
  assert.deepEqual(
    await updateMatching(cancelled.next, controller.signal, () =>
      controller.abort(),
    ),
    { updated: 1, skipped: 0, failed: 0, stopped: "Cancelled" },
  );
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
