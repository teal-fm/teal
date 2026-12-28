/**
 * Checks which release ID getPlays lends a play that has none, for its cover.
 * It writes plays, so point it at a throwaway HappyView with the scripts synced.
 * PSQL is a command that reaches its database:
 *
 *   HAPPYVIEW_CLIENT_KEY=... HAPPYVIEW_CLIENT_SECRET=... \
 *     PSQL="docker compose -f happyview/compose.yaml exec -T postgres psql -U happyview" \
 *     node --test happyview/coverEdition.test.ts
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

import type { PlaysPage } from "../src/lib/types.ts";

const baseUrl = process.env.HAPPYVIEW_URL ?? "http://127.0.0.1:3010";

const [psql, ...psqlArgs] = (process.env.PSQL ?? "").split(" ");
assert.ok(psql, "Set PSQL to a command that reaches a throwaway database.");

// New names each run, so earlier runs' plays don't count.
const run = Date.now().toString(36);
const did = `did:plc:${run}`;
const artist = `Band ${run}`;
const remixer = `Remixer ${run}`;
const PLAIN = "mbid:00000000-0000-4000-8000-000000000001";
const VINYL = "mbid:00000000-0000-4000-8000-000000000002";

async function page(params: Record<string, string>) {
  const search = Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  const response = await fetch(
    `${baseUrl}/xrpc/fm.teal.site.getPlays?${search}`,
    {
      headers: {
        "X-Client-Key": process.env.HAPPYVIEW_CLIENT_KEY ?? "",
        "X-Client-Secret": process.env.HAPPYVIEW_CLIENT_SECRET ?? "",
      },
    },
  );
  assert.equal(response.status, 200);

  return (await response.json()) as PlaysPage;
}

interface Listen {
  track: string;
  artists?: string[];
  edition?: string;
  mbid?: string;
}

/** Writes an album's listens, newest first, and returns the covers they borrow. */
async function borrowed(release: string, listens: Listen[]) {
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const now = Math.floor(Date.now() / 1000);
  const statements = listens.flatMap(({ track, artists = [artist], edition, mbid }, i) => {
    const rkey = `${release}-${i}`.replaceAll(" ", "");
    const record = JSON.stringify({
      trackName: track,
      artists: artists.map((artistName) => ({ artistName })),
      releaseName: release,
      releaseDiscriminant: edition,
      releaseMbId: mbid,
    });
    return [
      `INSERT INTO happyview_records (uri, did, collection, rkey, record, cid, created_at)
       VALUES (${[`at://${did}/fm.teal.feed.play/${rkey}`, did, "fm.teal.feed.play", rkey, record, "cid", new Date().toISOString()].map(quote).join(", ")});`,
      `INSERT INTO teal_listens (did, rkey, stable, played_at, track, artist, release_name, release_mbid)
       VALUES (${quote(did)}, ${quote(rkey)}, true, ${now - 60 - i}, ${quote(track)}, ${quote(artists[0])}, ${quote(release)}, ${mbid ? quote(mbid) : "NULL"});`,
    ];
  });
  execFileSync(psql, [...psqlArgs, "-X", "-q", "-v", "ON_ERROR_STOP=1"], {
    input: `SET standard_conforming_strings = on;\n${statements.join("\n")}`,
  });

  // Everything of this account's, so remixes credited to someone else count too.
  const { plays: all } = await page({ did, limit: "100" });
  const plays = all.filter((play) => play.releaseName === release);
  assert.equal(plays.length, listens.length);

  return Object.fromEntries(plays.map((play) => [play.trackName, play.coverMbId]));
}

await page({ limit: "1" }); // Creates the tables on a new HappyView.

test("a play borrows from its own edition before a newer play of another", async () => {
  const covers = await borrowed("Editions", [
    { track: "Linked vinyl", edition: "Limited Vinyl Edition", mbid: VINYL },
    { track: "Linked", mbid: PLAIN },
    { track: "Plain" },
    { track: "Empty", edition: "" },
    { track: "Vinyl", edition: "limited vinyl edition" },
  ]);
  assert.deepEqual(covers, {
    "Linked vinyl": undefined,
    Linked: undefined,
    Plain: PLAIN,
    Empty: PLAIN,
    Vinyl: VINYL,
  });
});

test("a play whose edition nobody linked borrows from the newest", async () => {
  const covers = await borrowed("Unlinked", [
    { track: "Linked vinyl", edition: "Vinyl", mbid: VINYL },
    { track: "Linked", mbid: PLAIN },
    { track: "Deluxe", edition: "Deluxe" },
  ]);
  assert.equal(covers.Deluxe, VINYL);
});

test("a remix borrows its edition from the other artists credited", async () => {
  const remix = [remixer, "Nobody", artist];
  const covers = await borrowed("Guests", [
    { track: "Linked remix", artists: [remixer], edition: "Vinyl", mbid: VINYL },
    { track: "Linked", mbid: PLAIN },
    { track: "Remix", artists: remix },
    { track: "Vinyl remix", artists: remix, edition: "Vinyl" },
    { track: "Uncredited", artists: [remixer] },
  ]);
  assert.equal(covers.Remix, PLAIN);
  assert.equal(covers["Vinyl remix"], VINYL);
  assert.equal(covers.Uncredited, VINYL);
});

test("a name many albums share isn't borrowed from other artists", async () => {
  const covers = await borrowed("Greatest Hits", [
    { track: "Linked", mbid: PLAIN },
    { track: "Duet", artists: [remixer, artist] },
  ]);
  assert.equal(covers.Duet, undefined);
});

test("an album nobody linked has nothing to borrow", async () => {
  const covers = await borrowed("Nothing", [{ track: "Plain" }]);
  assert.equal(covers.Plain, undefined);
});

test("a record Postgres can't read doesn't fail the list", async () => {
  const covers = await borrowed("Broken", [
    { track: "Linked", edition: "\0", mbid: PLAIN },
    { track: "Plain" },
  ]);
  assert.equal(covers.Plain, PLAIN);
});
