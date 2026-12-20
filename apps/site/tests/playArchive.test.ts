import assert from "node:assert/strict";
import { test } from "node:test";
import { exportRepoCar, prepareCommit, type RepoWriteOp } from "@atcute/repo";
import { strFromU8, unzipSync } from "fflate";

import { playArchive } from "../src/lib/playArchive.ts";

const did = "did:plc:listener";
const stable = "fm.teal.feed.play";
const alpha = "fm.teal.alpha.feed.play";

async function repo(writes: RepoWriteOp[]) {
  const commit = await prepareCommit({
    did,
    rev: "3lprcc55bb222",
    prevData: null,
    writes,
    signer: { sign: async () => new Uint8Array(64) },
  });
  const chunks = exportRepoCar({
    blocks: commit.newBlocks.set(commit.cid, commit.commitBytes),
    commitCid: commit.cid,
  });
  return Buffer.concat([...chunks]);
}

function create(
  collection: string,
  rkey: string,
  trackName: string,
): RepoWriteOp {
  return {
    action: "create",
    collection,
    rkey,
    record: { $type: collection, trackName, artists: [] },
  };
}

async function unpack(car: Uint8Array) {
  let count = 0;
  const zip = playArchive(did, car, (n) => {
    count = n;
  });
  assert.equal(zip.type, "application/zip");
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  const pages = Object.values(files).map((file) => JSON.parse(strFromU8(file)));
  assert.equal(
    pages.reduce((n, page) => n + page.length, 0),
    count,
  );
  return pages;
}

test("keeps only Teal plays and prefers stable twins without dropping repeats", async () => {
  const car = await repo([
    create("app.bsky.feed.post", "z", "Unrelated"),
    create(alpha, "d", "Legacy"),
    create(alpha, "c", "Old"),
    create(stable, "c", "Edited"),
    create(stable, "b", "Edited"),
    create(alpha, "a", "First"),
  ]);
  const [rows] = await unpack(car);
  assert.deepEqual(
    rows.map((row: { uri: string }) => row.uri),
    [
      `at://${did}/${alpha}/d`,
      `at://${did}/${stable}/c`,
      `at://${did}/${stable}/b`,
      `at://${did}/${alpha}/a`,
    ],
  );
  assert.deepEqual(rows[1].value, {
    $type: stable,
    trackName: "Edited",
    artists: [],
  });
  assert.ok(rows[1].cid);
  assert.equal(rows[1].cid, rows[2].cid);
});

test("rejects wrong accounts and incomplete CARs, but allows empty histories", async () => {
  const empty = await repo([]);
  assert.deepEqual(await unpack(empty), [[]]);
  assert.throws(() => playArchive("did:plc:other", empty, () => {}));
  assert.throws(() => playArchive(did, empty.subarray(0, -1), () => {}));
});

test("splits a six-figure history into independently readable JSON arrays", async () => {
  const total = 100_001;
  const car = await repo(
    Array.from({ length: total }, (_, i) =>
      create(stable, String(i).padStart(6, "0"), "Repeat"),
    ),
  );
  const pages = await unpack(car);
  assert.deepEqual(
    pages.map((page) => page.length),
    [50_000, 50_000, 1],
  );
  let key = total;
  for (const page of pages) {
    for (const row of page) {
      assert.equal(
        row.uri,
        `at://${did}/${stable}/${String(--key).padStart(6, "0")}`,
      );
    }
  }
});
