/**
 * Checks which release ID an album without one borrows. Adds made-up plays to
 * the local compose database and removes them afterwards, so never point it at
 * a real instance:
 *
 *   HAPPYVIEW_CLIENT_KEY=... HAPPYVIEW_CLIENT_SECRET=... \
 *     node --test happyview/albumRows.test.ts
 *
 * TEST_PSQL is the command that takes SQL, if it isn't the compose stack's psql.
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { after, before, test } from "node:test";

import type { ActorStats } from "../src/lib/types.ts";

const baseUrl = process.env.HAPPYVIEW_URL ?? "http://127.0.0.1:3010";
const psql =
  process.env.TEST_PSQL ??
  `docker compose -f ${import.meta.dirname}/compose.yaml exec -T postgres psql -U happyview`;
const LISTENER = "did:web:listener.album-rows.invalid";
const OTHERS = "did:web:others.album-rows.invalid";
const NOW = Math.floor(Date.now() / 1000);

/** Everyone else's plays of an album: seconds ago, and the release ID if any. */
type Plays = [ago: number, id?: string][];

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** `count` plays without an ID, one a second, the newest `from` seconds ago. */
const unlinked = (count: number, from = 1): Plays =>
  Array.from({ length: count }, (_, n) => [from + n]);

const cases: { name: string; plays: Plays; borrows?: string }[] = [
  { name: "ID on the 50th newest play", plays: [...unlinked(49), [50, id(1)]], borrows: id(1) },
  { name: "ID on the 51st newest play", plays: [...unlinked(50), [51, id(2)]] },
  { name: "no ID on any play", plays: unlinked(60) },
  { name: "no plays by anyone else", plays: [] },
  { name: "newest of two IDs", plays: [[9, id(3)], [5], [7, id(4)]], borrows: id(4) },
  {
    name: "49 newer, more tied with the ID",
    plays: [...unlinked(49), [50], [50], [50, id(5)], [50]],
    borrows: id(5),
  },
  {
    name: "50 newer, the last few tied",
    plays: [...unlinked(47), [48], [48], [48], [49, id(6)]],
  },
  {
    name: "every play tied",
    plays: [...unlinked(60).map((): [number] => [1]), [1, id(7)]],
    borrows: id(7),
  },
];

const sql = (text: string) =>
  execSync(`${psql} -X -q -v ON_ERROR_STOP=1`, { input: text });

const removal = `
  DELETE FROM teal_play_facts WHERE listener_id IN
    (SELECT id FROM teal_listeners WHERE did IN ('${LISTENER}', '${OTHERS}'));
  DELETE FROM teal_user_stats WHERE did IN ('${LISTENER}', '${OTHERS}');
  DELETE FROM teal_listeners WHERE did IN ('${LISTENER}', '${OTHERS}');
  DELETE FROM teal_site_cache WHERE key = 'actor-counts:${LISTENER}';
  DELETE FROM teal_releases WHERE id LIKE '00000000-0000-4000-8000-%';`;

before(async () => {
  // Any query creates the tables on a fresh install.
  await releases();
  const rows = cases.flatMap(({ name, plays }) => [
    // Only an album name shared by several artists borrows an ID. The listener's
    // own play is the oldest, so it never counts as a newer one.
    [LISTENER, 1000, "Album Rows", name, undefined],
    [LISTENER, 1000, "Somebody Else", name, undefined],
    ...plays.map(([ago, mbid]) => [OTHERS, ago, "album rows", name.toUpperCase(), mbid]),
  ]);
  const values = rows.map(
    ([did, ago, artist, release, mbid], n) =>
      `('${did}', 'play${n}', true, ${NOW - Number(ago)}, 'Track', '${artist}', '${release}', ${mbid ? `'${mbid}'` : "NULL"})`,
  );
  sql(`BEGIN; ${removal}
    SELECT count(teal_put(did, rkey, stable, at, track, artist, release, mbid)) FROM (VALUES
      ${values.join(",\n")}
    ) v (did, rkey, stable, at, track, artist, release, mbid); COMMIT;`);
});

after(() => sql(removal));

async function releases() {
  const response = await fetch(
    `${baseUrl}/xrpc/fm.teal.site.getActorStats?did=${LISTENER}&period=all&only=releases&limit=50`,
    {
      headers: {
        "X-Client-Key": process.env.HAPPYVIEW_CLIENT_KEY ?? "",
        "X-Client-Secret": process.env.HAPPYVIEW_CLIENT_SECRET ?? "",
      },
    },
  );
  assert.equal(response.status, 200);
  const { releases } = (await response.json()) as ActorStats;

  // HappyView sends an empty list as an object.
  return Array.isArray(releases) ? releases : [];
}

for (const { name, borrows } of cases)
  test(name, async () => {
    const album = (await releases()).find(
      ({ releaseName, artist }) => releaseName === name && artist === "Album Rows",
    );
    assert.ok(album, "the album is missing from the ranking");
    assert.equal(album.releaseMbId ?? undefined, borrows);
  });
