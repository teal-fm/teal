import assert from "node:assert/strict";
import { test } from "node:test";

import { scanDuplicates, type ScanPage } from "../src/lib/duplicates.ts";
import type { Play } from "../src/lib/types.ts";

const did = "did:plc:listener";
const recording = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const another = "aaaaaaaa-bbbb-cccc-dddd-ffffffffffff";

function play(key: string, seconds: number, fields: Partial<Play> = {}): Play {
  return {
    did,
    uri: `at://${did}/fm.teal.feed.play/${key}`,
    playedTime: new Date(1_700_000_000_000 + seconds * 1000).toISOString(),
    trackName: "A song",
    artists: ["Björk", "Guest"],
    ...fields,
  };
}

function scan(plays: Play[]) {
  return scanDuplicates(
    did,
    async () => ({ plays, scanned: plays.length }),
    () => {},
    new AbortController().signal,
  );
}

test("matches across pages, counts only extra records, and doesn't chain later replays", async () => {
  const first = play("e", 10, { recordingMbId: recording });
  const second = play("c", 7, {
    uri: `at://${did}/fm.teal.alpha.feed.play/c`,
    artists: [" BJO\u0308RK ", "guest"],
    trackName: " a    SONG ",
    client: "other",
  });
  const third = play("b", 5, {
    recordingMbId: `mbid:${recording.toUpperCase()}`,
    trackName: "Alternate spelling",
    artists: [],
  });
  const progress: number[] = [];
  const result = await scanDuplicates(
    did,
    async (cursor) => {
      if (!cursor) return { scanned: 10000, plays: [first], cursor: "next" };
      assert.equal(cursor, "next");
      return {
        scanned: 4,
        plays: [
          play("d", 8, { trackName: "Another song" }),
          second,
          third,
          play("a", 4),
        ],
      };
    },
    (n) => progress.push(n),
    new AbortController().signal,
  );
  assert.deepEqual(progress, [10000, 10004]);
  assert.deepEqual(result, {
    scanned: 10004,
    groups: [[first, second, third]],
    extras: 2,
  });
});

test("simultaneous plays stay separate by recording, credits and version", async () => {
  const a = play("a", 0, { recordingMbId: recording });
  const b = play("b", 0, { recordingMbId: another });
  const c = play("c", 0, { recordingMbId: recording });
  const d = play("d", 0, { recordingMbId: another });
  const result = await scan([
    a,
    b,
    c,
    d,
    play("e", 0, { artists: ["Someone else"] }),
    play("f", 0, { trackDiscriminant: "Live" }),
    play("g", 0, { artists: ["Björk"] }),
  ]);
  assert.deepEqual(result.groups, [
    [a, c],
    [b, d],
  ]);
  assert.equal(result.extras, 2);
});

test("an unlinked play can't join two conflicting recordings", async () => {
  const a = play("a", 0);
  const b = play("b", 0, { recordingMbId: recording });
  const c = play("c", 0, { recordingMbId: another });
  assert.deepEqual((await scan([a, b, c])).groups, [[a, b]]);
});

test("ignores twins, missing times, incomplete credits and ordinary repeats", async () => {
  assert.deepEqual(await scan([]), { scanned: 0, extras: 0, groups: [] });
  const result = await scan([
    play("a", 10),
    play("a", 10, { uri: `at://${did}/fm.teal.alpha.feed.play/a` }),
    play("b", 10, { playedTime: undefined }),
    play("c", 10, { playedTime: "nonsense" }),
    play("d", 10, { artists: [] }),
    play("e", 10, { artists: [] }),
    play("f", 4),
  ]);
  assert.equal(result.groups.length, 0);
});

test("skips pages with no candidates and doesn't publish partial or cross-account results", async () => {
  const controller = new AbortController();
  for (const next of [
    async () => {
      throw new Error("Offline");
    },
    async () => ({ scanned: 10000, plays: [], cursor: "again" }),
    async () => ({ scanned: 0, plays: [], cursor: "other" }),
    async () => ({
      scanned: 1,
      plays: [play("a", 0, { did: "did:plc:other" })],
    }),
  ]) {
    await assert.rejects(
      scanDuplicates(
        did,
        async (cursor): Promise<ScanPage> =>
          cursor ? next() : { scanned: 10000, plays: [], cursor: "again" },
        () => {},
        controller.signal,
      ),
    );
  }
});

test("cancelling during a request stops progress and pagination", async () => {
  const controller = new AbortController();
  await assert.rejects(
    scanDuplicates(
      did,
      async () => {
        controller.abort();
        return { scanned: 1, plays: [], cursor: "more" };
      },
      () => assert.fail("progress after cancellation"),
      controller.signal,
    ),
    { name: "AbortError" },
  );
});
