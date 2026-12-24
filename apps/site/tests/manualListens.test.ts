import assert from "node:assert/strict";
import { test } from "node:test";

import {
  clip,
  listenOf,
  saveListens,
  startTimes,
  type ManualListen,
} from "../src/lib/manualListens.ts";
import type { MbTrack } from "../src/lib/musicbrainz.ts";

const NOON = Date.parse("2026-07-18T12:00:00.000Z");
const minutes = (n: number) => n * 60_000;

const track = (change: Partial<MbTrack> = {}): MbTrack => ({
  id: "33333333-3333-4333-8333-333333333333",
  recordingId: "44444444-4444-4444-8444-444444444444",
  number: "1",
  name: "First",
  length: 123_900,
  artists: [{ name: "Someone", id: "11111111-1111-4111-8111-111111111111" }],
  credit: "Someone",
  ...change,
});
const album = { id: "22222222-2222-4222-8222-222222222222", name: "Album" };

test("plays tracks back to back from the start", () => {
  const tracks = [{ length: minutes(2) }, {}, { length: minutes(4) }];

  // An unknown length takes up three minutes.
  assert.deepEqual(startTimes(tracks, "started", NOON), [
    NOON,
    NOON + minutes(2),
    NOON + minutes(5),
  ]);
});

test("ends the last track at the time given", () => {
  const tracks = [{ length: minutes(2) }, { length: minutes(4) }];

  assert.deepEqual(startTimes(tracks, "finished", NOON), [
    NOON - minutes(6),
    NOON - minutes(4),
  ]);
});

test("never records a made-up length", () => {
  assert.equal(listenOf(album, track(), NOON).duration, 123);
  assert.equal(
    listenOf(album, track({ length: undefined }), NOON).duration,
    undefined,
  );
});

test("clips names to 256 bytes without splitting a character", () => {
  assert.equal(clip("a".repeat(256)), "a".repeat(256));
  const clipped = clip("交響曲".repeat(60));

  assert.ok(new TextEncoder().encode(clipped).length <= 256);
  assert.match(clipped, /^[交響曲]+…$/);
});

const listens = Array.from({ length: 25 }, (_, i) =>
  listenOf(album, track({ name: String(i) }), NOON + i),
);

test("saves in order, a batch at a time", async () => {
  const sent: ManualListen[] = [];
  const counts: number[] = [];
  const stopped = await saveListens(
    listens,
    0,
    async (input) => {
      sent.push(...input.listens);
      return { saved: input.listens.length };
    },
    (saved) => counts.push(saved),
  );

  assert.equal(stopped, undefined);
  assert.deepEqual(sent, listens);
  assert.deepEqual(counts, [10, 20, 25]);
});

test("stops at the first listen that fails, and picks up from there", async () => {
  let saved = 0;
  let calls = 0;
  const onSaved = (n: number) => {
    saved = n;
  };
  const stopped = await saveListens(
    listens,
    0,
    async () =>
      ++calls === 1 ? { saved: 10 } : { saved: 3, message: "Server said no." },
    onSaved,
  );
  assert.equal(stopped, "Server said no.");
  assert.equal(saved, 13);
  assert.equal(calls, 2);

  const sent: ManualListen[] = [];
  await saveListens(
    listens,
    saved,
    async (input) => {
      sent.push(...input.listens);
      return { saved: input.listens.length };
    },
    onSaved,
  );
  assert.deepEqual(sent, listens.slice(13));
  assert.equal(saved, 25);
});

test("counts nothing from a batch whose reply was lost", async () => {
  let saved = 0;
  const stopped = await saveListens(
    listens,
    0,
    async () => {
      if (saved > 0) throw new TypeError("Failed to fetch");
      return { saved: 10 };
    },
    (n) => {
      saved = n;
    },
  );

  assert.equal(saved, 10);
  assert.equal(stopped, "Couldn't reach teal.fm.");
});
