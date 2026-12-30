/**
 * Checks that names with typographic and typewriter punctuation ("Don’t" and
 * "Don't") are the same music, for plays indexed by the scripts and for older
 * rows after storage/plain-names.sql. It writes plays, so point it at a
 * throwaway HappyView with the scripts synced. PSQL is a command that reaches
 * its database:
 *
 *   HAPPYVIEW_CLIENT_KEY=... HAPPYVIEW_CLIENT_SECRET=... \
 *     PSQL="docker compose -f happyview/compose.yaml exec -T postgres psql -U happyview" \
 *     node --test happyview/plainNames.test.ts
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { ActorStats, MusicStats, PlaysPage } from "../src/lib/types.ts";

const baseUrl = process.env.HAPPYVIEW_URL ?? "http://127.0.0.1:3010";

const [psql, ...psqlArgs] = (process.env.PSQL ?? "").split(" ");
assert.ok(psql, "Set PSQL to a command that reaches a throwaway database.");

const sql = (statements: string) =>
  execFileSync(psql, [...psqlArgs, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"], {
    input: statements,
    encoding: "utf8",
  }).trim();

async function query<T>(name: string, params: Record<string, string>) {
  const search = Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  const response = await fetch(`${baseUrl}/xrpc/fm.teal.site.${name}?${search}`, {
    headers: {
      "X-Client-Key": process.env.HAPPYVIEW_CLIENT_KEY ?? "",
      "X-Client-Secret": process.env.HAPPYVIEW_CLIENT_SECRET ?? "",
    },
  });
  assert.equal(response.status, 200);

  return (await response.json()) as T;
}

// New names each run, so earlier runs' plays don't count.
const run = Date.now().toString(36);
const did = `did:plc:${run}`;
const plain = {
  artist: `Guns N' Jay-Z ${run}`,
  release: `Don't Get "Too" Close... ${run}`,
  track: `It's ${run}`,
};
const fancy = {
  artist: `Guns N’ Jay‐Z ${run}`,
  release: `Don’t Get “Too” Close… ${run}`,
  track: `It’s ${run}`,
};

await query("getMusicStats", { artist: run }); // Creates the tables on a new HappyView.

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const now = Math.floor(Date.now() / 1000);
sql(
  [plain, fancy, fancy]
    .map(({ artist, release, track }, i) => {
      const uri = `at://${did}/fm.teal.feed.play/${i}`;
      const record = JSON.stringify({
        trackName: track,
        artists: [{ artistName: artist }],
        releaseName: release,
      });
      return `INSERT INTO happyview_records (uri, did, collection, rkey, record, cid, created_at)
          VALUES (${quote(uri)}, '${did}', 'fm.teal.feed.play', '${i}', ${quote(record)}, 'cid', now()::text);
        INSERT INTO teal_listens (did, rkey, stable, played_at, track, artist, release_name)
          VALUES ('${did}', '${i}', true, ${now - 60 - i}, ${quote(track)}, ${quote(artist)}, ${quote(release)});`;
    })
    .join("\n"),
);
const revision = () => sql(`SELECT xmin FROM teal_user_stats WHERE did = '${did}'`);
const before = revision();
const migration = readFileSync(`${import.meta.dirname}/storage/plain-names.sql`, "utf8");
sql(migration);

test("old rows are rewritten once, and their listener is counted again", () => {
  assert.equal(
    sql(`SELECT DISTINCT artist, release_name, track FROM teal_listens WHERE did = '${did}'`),
    `${plain.artist}|${plain.release}|${plain.track}`,
  );
  const after = revision();
  assert.notEqual(after, before);
  sql(migration);
  assert.equal(revision(), after);
});

for (const [spelling, { artist, release, track }] of Object.entries({ plain, fancy })) {
  test(`${spelling}: artist, album and track pages have every play`, async () => {
    for (const music of [{ artist }, { artist, release }, { artist, track }]) {
      const stats = await query<MusicStats>("getMusicStats", music);
      assert.equal(stats.totalPlays, 3);
      assert.equal(stats.artist, plain.artist);
      const { plays } = await query<PlaysPage>("getPlays", music);
      assert.equal(plays.length, 3);
      // Listens keep the names their records have.
      assert.equal(plays[1].trackName, fancy.track);
    }
  });

  test(`${spelling}: library pages have every play, and repeat the names asked for`, async () => {
    for (const music of [{ artist }, { artist, release }, { artist, track }]) {
      const stats = await query<ActorStats>("getActorStats", { did, period: "all", ...music });
      assert.equal(stats.plays, 3);
      assert.deepEqual(stats.music, music);
      if (!("release" in music) && !("track" in music)) assert.equal(stats.releases.length, 1);
    }
  });
}

test("a profile ranks them once", async () => {
  const stats = await query<ActorStats>("getActorStats", { did, period: "all" });
  for (const ranking of [stats.artists, stats.releases, stats.tracks])
    assert.deepEqual(ranking.map(({ plays }) => plays), [3]);
});
