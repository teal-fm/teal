import assert from "node:assert/strict";
import { test } from "node:test";

import { avatarUrl, listenedTo, sameName, ticksFor } from "../src/lib/format.ts";

const spaces = (text: string) => text.replaceAll("\u00a0", " ");

test("sameName ignores case and typographic punctuation", () => {
  assert.ok(sameName("Guns N’ Roses", "guns n' roses"));
  assert.ok(sameName("“a‐ha”…", '"A-ha"...'));
  assert.ok(!sameName("Dont", "Don't"));
});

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

const AVATAR = "https://cdn.bsky.app/img/avatar/plain/did:plc:abc/bafkrei";
const THUMBNAIL =
  "https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:abc/bafkrei";

test("small Bluesky avatars load the thumbnail", () => {
  assert.equal(avatarUrl(AVATAR, 34), THUMBNAIL);
  assert.equal(avatarUrl(`${AVATAR}@jpeg`, 34), `${THUMBNAIL}@jpeg`);
  // 42px is the largest that 128px covers on a 3x screen.
  assert.equal(avatarUrl(AVATAR, 42), THUMBNAIL);
  assert.equal(avatarUrl(AVATAR, 43), AVATAR);
});

test("large, missing and other hosts' avatars are left alone", () => {
  assert.equal(avatarUrl(AVATAR, 56), AVATAR);
  assert.equal(avatarUrl(AVATAR, 88), AVATAR);
  assert.equal(avatarUrl(undefined, 34), undefined);
  for (const url of [
    "https://example.com/img/avatar/plain/did:plc:abc/bafkrei",
    `https://example.com/?url=${AVATAR}`,
    THUMBNAIL,
  ])
    assert.equal(avatarUrl(url, 34), url);
});
