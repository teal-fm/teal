import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applyCleanup,
  planGroup,
  suggestedKeeper,
} from "../src/lib/mergePlays.ts";
import type { Play } from "../src/lib/types.ts";

const did = "did:plc:listener";
const recording = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const release = "aaaaaaaa-bbbb-cccc-dddd-ffffffffffff";

function play(key: string, fields: Partial<Play> = {}): Play {
  return {
    did,
    uri: `at://${did}/fm.teal.feed.play/${key}`,
    cid: `cid-${key}`,
    trackName: "Song",
    artists: ["Artist"],
    releaseName: "Album",
    ...fields,
  };
}

test("prefers complete listens, lets the listener override the suggestion and preserves the keeper", () => {
  const a = play("a", {
    recordingMbId: recording,
    isrc: "USABC1234567",
    duration: 96,
  });
  const b = play("b", { duration: 98, releaseMbId: release });
  assert.equal(suggestedKeeper([a, b]), a);
  const plan = planGroup([a, b], b);
  assert.deepEqual(plan.remove, [a]);
  assert.equal(plan.keep, b);
  assert.deepEqual(
    plan.fill.map((d) => [d.field, d.source]),
    [
      ["recordingMbId", a.uri],
      ["isrc", a.uri],
    ],
  );
  assert.equal(b.duration, 98);
  assert.equal(b.isrc, undefined);
});

test("skips conflicting or invalid details and never borrows an ID from a different album or edition", () => {
  const a = play("a");
  const b = play("b", {
    releaseName: "Other",
    releaseMbId: release,
    duration: 120,
    isrc: "invalid",
    recordingMbId: recording,
  });
  const c = play("c", {
    releaseDiscriminant: "Live",
    releaseMbId: release,
    duration: 130,
    recordingMbId: `mbid:${recording.toUpperCase()}`,
  });
  assert.deepEqual(
    planGroup([a, b, c], a).fill.map((d) => d.field),
    ["recordingMbId"],
  );
  assert.deepEqual(
    planGroup([a, play("d", { releaseMbId: release })], a).fill.map(
      (d) => d.field,
    ),
    ["releaseMbId"],
  );
});

test("delete-only sends only versions of selected records, including twins", async () => {
  const a = play("a", { twinCid: "legacy-a" });
  const b = play("b", { duration: 120 });
  const progress: number[] = [];
  await applyCleanup(
    did,
    [planGroup([a, b], a)],
    false,
    async (batch) => {
      assert.deepEqual(JSON.parse(JSON.stringify(batch)), {
        keep: { uri: a.uri, cid: a.cid, twinCid: "legacy-a" },
        remove: [{ uri: b.uri, cid: b.cid }],
        fill: [],
      });
      return { removed: 1, cid: "cid-a" };
    },
    (n) => progress.push(n),
    new AbortController().signal,
  );
  assert.deepEqual(progress, [1]);
});

test("large groups save from donors first, then use the updated CID and count confirmed deletes", async () => {
  const a = play("a");
  const others = Array.from({ length: 21 }, (_, i) => play(String(i)));
  const donor = play("last", { duration: 123 });
  const plan = planGroup([a, ...others, donor], a);
  const progress: number[] = [];
  const targets: string[] = [];
  await applyCleanup(
    did,
    [plan],
    true,
    async ({ keep, remove, fill }) => {
      assert.equal(keep.cid, progress.length ? "new" : "cid-a");
      assert.deepEqual(
        fill,
        progress.length ? [] : [{ field: "duration", source: donor.uri }],
      );
      if (!progress.length) assert.ok(remove.some((p) => p.uri === donor.uri));
      targets.push(...remove.map((p) => p.uri));
      return { removed: remove.length, cid: "new" };
    },
    (n) => progress.push(n),
    new AbortController().signal,
  );
  assert.deepEqual(progress, [10, 20, 22]);
  assert.deepEqual(targets.sort(), plan.remove.map((p) => p.uri).sort());
  assert.equal(a.cid, "cid-a");
});

test("rejects cross-account, unversioned, and overlapping selections before the first request", async () => {
  const a = play("a"),
    b = play("b"),
    c = play("c");
  for (const bad of [
    a,
    play("d", { cid: undefined }),
    play("d", { uri: "at://did:plc:other/fm.teal.feed.play/d" }),
    play("d", { uri: `at://${did}/fm.teal.alpha.feed.play/b` }),
  ]) {
    let sends = 0;
    await assert.rejects(
      applyCleanup(
        did,
        [planGroup([a, b], a), planGroup([c, bad], c)],
        true,
        async () => {
          sends++;
          return { removed: 1, cid: "cid" };
        },
        () => {},
        new AbortController().signal,
      ),
    );
    assert.equal(sends, 0);
  }
});

test("stops after a failed, incomplete or cancelled batch without retrying", async () => {
  const plans = ["a", "b", "c"].map((key) => {
    const keep = play(key);
    return planGroup([keep, play(`${key}2`)], keep);
  });
  for (const mode of ["cancel", "throw", "partial"]) {
    const controller = new AbortController();
    let calls = 0;
    const progress: number[] = [];
    await assert.rejects(
      applyCleanup(
        did,
        plans,
        false,
        async () => {
          calls++;
          if (calls === 1) {
            if (mode === "cancel") controller.abort();
            return { removed: 1, cid: "cid" };
          }
          if (mode === "throw") throw new Error("lost response");
          return { removed: 0, cid: "cid" };
        },
        (n) => progress.push(n),
        controller.signal,
      ),
    );
    assert.deepEqual(progress, [1]);
    assert.equal(calls, mode === "cancel" ? 1 : 2);
  }
});
