import assert from "node:assert/strict";
import { test } from "node:test";

import { listenedTo, ticksFor } from "../src/lib/format.ts";

const spaces = (text: string) => text.replaceAll("\u00a0", " ");

test("listenedTo counts what was heard", () => {
  assert.equal(
    spaces(listenedTo(12345, 1001, 2, 5310)),
    "12,345 listens to 1,001 artists, 2 albums and 5,310 tracks",
  );
  assert.equal(
    spaces(listenedTo(1, 1, 1, 1)),
    "1 listen to 1 artist, 1 album and 1 track",
  );
  assert.equal(
    spaces(listenedTo(3, 1, 0, 2)),
    "3 listens to 1 artist, 0 albums and 2 tracks",
  );
});

test("listenedTo falls back to the listens alone", () => {
  assert.equal(spaces(listenedTo(12345)), "12,345 listens");
  assert.equal(spaces(listenedTo(0, 0, 0, 0)), "0 listens");
});

test("picks round ticks for a chart's axis", () => {
  assert.deepEqual(ticksFor(1), [0, 1]);
  assert.deepEqual(ticksFor(7), [0, 2, 4, 6]);
  assert.deepEqual(ticksFor(800), [0, 200, 400, 600, 800]);
  assert.deepEqual(ticksFor(1240), [0, 500, 1000]);
});
