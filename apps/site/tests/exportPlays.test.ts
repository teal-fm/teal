import assert from "node:assert/strict";
import { test } from "node:test";

import { exportPlays } from "../src/lib/exportPlays.ts";

const did = "did:plc:listener";
const play = {
  uri: `at://${did}/fm.teal.feed.play/b`,
  cid: "cid-b",
  record: JSON.stringify({
    trackName: 'A "song" 🎶',
    artists: [],
    duration: 0,
  }),
};

test("exports every page with original record metadata and no profile fields", async () => {
  const progress: number[] = [];
  const legacy = {
    uri: `at://${did}/fm.teal.alpha.feed.play/a`,
    cid: "cid-a",
    record:
      '{"trackName":"Song","artistNames":["Artist"],"extra":9007199254740993}',
  };
  const file = await exportPlays(
    did,
    async (cursor) => {
      if (!cursor) return { plays: [play], cursor: "b" };
      assert.equal(cursor, "b");
      return { plays: [legacy] };
    },
    (count) => progress.push(count),
  );

  assert.equal(file.type, "application/json");
  assert.deepEqual(progress, [1, 2]);
  const json = await file.text();
  assert.ok(json.includes(legacy.record));
  assert.deepEqual(
    JSON.parse(json),
    [play, legacy].map(({ uri, cid, record }) => ({
      uri,
      cid,
      value: JSON.parse(record),
    })),
  );
});

test("empty histories and an empty final page produce valid JSON", async () => {
  for (const plays of [[], [play]]) {
    const file = await exportPlays(
      did,
      async (cursor) =>
        cursor || !plays.length ? { plays: [] } : { plays, cursor: "b" },
      () => {},
    );
    assert.equal(JSON.parse(await file.text()).length, plays.length);
  }
});

test("rejects partial, stalled, malformed, and cross-account exports", async () => {
  for (const nextPage of [
    async () => {
      throw new Error("Network failure");
    },
    async () => ({ plays: [play], cursor: "b" }),
    async () => ({ plays: [{ ...play, record: "{" }] }),
    async () => ({
      plays: [{ ...play, uri: "at://did:plc:other/fm.teal.feed.play/a" }],
    }),
  ]) {
    await assert.rejects(
      exportPlays(
        did,
        async (cursor) =>
          cursor ? nextPage() : { plays: [play], cursor: "b" },
        () => {},
      ),
    );
  }
});
