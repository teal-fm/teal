/**
 * Checks when a profile's all-time artist and track counts are reused, and when
 * they're counted again. Adds made-up plays to the local compose database and
 * removes them afterwards, so never point it at a real instance:
 *
 *   HAPPYVIEW_CLIENT_KEY=... HAPPYVIEW_CLIENT_SECRET=... \
 *     node --test happyview/actorCounts.test.ts
 *
 * TEST_PSQL is the command that takes SQL, if it isn't the compose stack's psql.
 */
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test, type TestContext } from "node:test";

import type { ActorStats } from "../src/lib/types.ts";

const baseUrl = process.env.HAPPYVIEW_URL ?? "http://127.0.0.1:3010";
const psql =
  process.env.TEST_PSQL ??
  `docker compose -f ${import.meta.dirname}/compose.yaml exec -T postgres psql -U happyview`;
const LISTENER = "did:web:listener.actor-counts.invalid";
const NOW = Math.floor(Date.now() / 1000);
const KEY = `actor-counts:${LISTENER}`;
/** Counts no listener here has, so an answer with them reused the saved ones. */
const SAVED = { artists: 77, tracks: 88, releases: 99 };

const sql = (text: string) =>
  execSync(`${psql} -X -q -At -v ON_ERROR_STOP=1`, { input: text }).toString().trim();

// The scripts' own statement for adding or changing a play.
const prelude = readFileSync(`${import.meta.dirname}/scripts/prelude.lua`, "utf8");
const statement = /local function index_play.*?db\.raw\(\[\[(.*?)\]\]/s.exec(prelude)?.[1];
const writes = (...plays: string[]) =>
  `PREPARE put(text, text, text, integer, bigint, text, text, text, text) AS ${statement};\n${plays.join("\n")}`;

interface Fields {
  collection?: string;
  track?: string;
  artist?: string;
  release?: string;
  ago?: number;
}

const uri = (rkey: string, collection = "fm.teal.feed.play") =>
  `at://${LISTENER}/${collection}/${rkey}`;
const put = (rkey: string, { collection, track, artist, release, ago }: Fields = {}) =>
  `EXECUTE put('${LISTENER}', '${rkey}', '${uri(rkey, collection)}', ${collection ? 0 : 1},
    ${NOW - (ago ?? 1000)}, '${track ?? `Track ${rkey}`}', '${artist ?? "One"}', '${release ?? "Album"}', '');`;
const remove = (rkey: string) =>
  `DELETE FROM teal_listens WHERE did = '${LISTENER}' AND rkey = '${rkey}' AND uri = '${uri(rkey)}';`;
const ALPHA = "fm.teal.alpha.feed.play";

const removal = `
  DELETE FROM teal_play_facts WHERE listener_id = (SELECT id FROM teal_listeners WHERE did = '${LISTENER}');
  DELETE FROM teal_user_stats WHERE did = '${LISTENER}';
  DELETE FROM teal_listeners WHERE did = '${LISTENER}';
  DELETE FROM teal_site_cache WHERE key = '${KEY}';`;

async function totals(period = "week") {
  const response = await fetch(
    `${baseUrl}/xrpc/fm.teal.site.getActorStats?did=${LISTENER}&period=${period}`,
    {
      headers: {
        "X-Client-Key": process.env.HAPPYVIEW_CLIENT_KEY ?? "",
        "X-Client-Secret": process.env.HAPPYVIEW_CLIENT_SECRET ?? "",
      },
    },
  );
  assert.equal(response.status, 200);
  const stats = (await response.json()) as ActorStats;
  return {
    artists: stats.totalArtists,
    tracks: stats.totalTracks,
    releases: stats.totalReleases,
  };
}

const saved = () =>
  JSON.parse(sql(`SELECT value FROM teal_site_cache WHERE key = '${KEY}'`));

/** Rewrites the saved answer, as if it had been saved `minutes` ago. */
const rewrite = (minutes: number, changes: object = {}) =>
  sql(`UPDATE teal_site_cache SET computed_at = ${NOW - minutes * 60},
    value = '${JSON.stringify({ ...saved(), countedAt: NOW - minutes * 60, ...changes })}' WHERE key = '${KEY}'`);

/** What the plays add up to: each is an artist's only track, all on one album each. */
const FOUR = { artists: 2, tracks: 4, releases: 2 };
const reused = (releases = FOUR.releases) => ({ ...SAVED, releases });

before(() => totals()); // Any query creates the tables on a fresh install.
beforeEach(async () => {
  sql(`${removal} ${writes(
    put("a"),
    put("b"),
    put("c", { artist: "Two", release: "Other" }),
    put("d", { collection: ALPHA, artist: "Two", release: "Other" }),
  )}`);
  assert.deepEqual(await totals(), FOUR);
  rewrite(16, SAVED);
});
after(() => sql(removal));

test("reuses everything for 15 minutes", async () => {
  rewrite(14, SAVED);
  sql(writes(put("e")));
  assert.deepEqual(await totals(), SAVED);
});

test("then reuses artists and tracks, and counts albums", async () => {
  assert.deepEqual(await totals(), reused());
});

const cases: { name: string; change: string; expected: object }[] = [
  { name: "a new play", change: writes(put("e")), expected: { ...FOUR, tracks: 5 } },
  { name: "a deleted play", change: remove("b"), expected: { ...FOUR, tracks: 3 } },
  {
    name: "a deleted play and a new one",
    change: writes(remove("b"), put("e", { artist: "Three" })),
    expected: { artists: 3, tracks: 4, releases: 3 },
  },
  {
    name: "an edited play",
    change: writes(put("b", { artist: "Three" })),
    expected: { artists: 3, tracks: 4, releases: 3 },
  },
  {
    name: "an edited play and a new one on the same connection",
    change: writes(put("b", { track: "Track a" }), put("e"), put("f")),
    expected: { ...FOUR, tracks: 5 },
  },
  {
    name: "a stable copy that names its alpha play differently",
    change: writes(put("d", { artist: "Two", track: "Track c", release: "Other" })),
    expected: { ...FOUR, tracks: 3 },
  },
  {
    name: "a play from the future coming due",
    // Added before the counts were saved, so only the clock has changed.
    change: `${writes(put("e", { ago: 60 }))}
      UPDATE teal_site_cache SET value = jsonb_set(value::jsonb, '{revision}',
        (SELECT to_jsonb(xmin::text) FROM teal_user_stats WHERE did = '${LISTENER}'))::text WHERE key = '${KEY}';`,
    expected: { ...FOUR, tracks: 5 },
  },
];

for (const { name, change, expected } of cases)
  test(`counts again after ${name}`, async () => {
    sql(change);
    assert.deepEqual(await totals(), expected);
  });

test("reuses after writes that change nothing", async () => {
  const revision = `SELECT xmin FROM teal_user_stats WHERE did = '${LISTENER}'`;
  const old = sql(revision);
  sql(writes(put("b"), put("c", { collection: ALPHA, artist: "Ignored" })));
  assert.equal(sql(revision), old);
  assert.deepEqual(await totals(), reused());
});

test("a new play writes the listener's row once", () => {
  const updates = "SELECT pg_stat_get_xact_tuples_updated('teal_user_stats'::regclass)";
  const [old, now] = sql(
    `BEGIN; ${updates}; ${writes(put("e"))} ${updates}; COMMIT;`,
  ).split("\n");
  assert.equal(Number(now) - Number(old), 1);
});

test("shows an album's new credit without a new play", async () => {
  // Two artists' plays of one album are two albums until MusicBrainz credits it.
  const id = "00000000-0000-4000-8000-00000000c0de";
  sql(`UPDATE teal_play_facts SET release_name = 'Shared', release_mbid = 'mbid:${id}'
    WHERE listener_id = (SELECT id FROM teal_listeners WHERE did = '${LISTENER}')`);
  try {
    assert.deepEqual(await totals(), reused(2));
    rewrite(16);
    sql(`INSERT INTO teal_releases VALUES ('${id}', 'Shared', 'Somebody', 1)
      ON CONFLICT (id) DO UPDATE SET title = 'Shared', artist = 'Somebody'`);
    assert.deepEqual(await totals(), reused(1));
  } finally {
    sql(`DELETE FROM teal_releases WHERE id = '${id}'`);
  }
});

test("counts again a day after counting, however often it was reused", async () => {
  const countedAt = NOW - 86_400 + 60;
  rewrite(16, { countedAt });
  assert.deepEqual(await totals(), reused());
  assert.equal(saved().countedAt, countedAt);
  rewrite(16, { countedAt: countedAt - 120 });
  assert.deepEqual(await totals(), FOUR);
  assert.ok(saved().countedAt >= NOW);
});

test("counts again when the counting has changed", async () => {
  rewrite(16, { version: 0 });
  assert.deepEqual(await totals(), FOUR);
});

test("counts again when saved by an older script", async () => {
  sql(`UPDATE teal_site_cache SET value = '${JSON.stringify(SAVED)}' WHERE key = '${KEY}'`);
  assert.deepEqual(await totals(), FOUR);
});

/** Locks a table until released, and says when a query waits for it. */
async function hold(t: TestContext, table: string) {
  const session = spawn("sh", ["-c", `${psql} -X -q -v ON_ERROR_STOP=1`]);
  const closed = new Promise((resolve) => session.once("close", resolve));
  session.stdin.write(`BEGIN; LOCK TABLE ${table};\n`);
  const until = async (granted: boolean) => {
    for (let tries = 0; ; tries++) {
      const locks = sql(`SELECT count(*) FROM pg_locks
        WHERE relation = '${table}'::regclass AND granted = ${granted}`);
      if (locks !== "0") return;
      assert.ok(tries < 50, `timed out waiting for ${table}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  const release = () => {
    session.stdin.end();
    return closed;
  };
  t.after(release);
  await until(true);
  return { blocks: () => until(false), release };
}

test("an edit during a count isn't missed by the next one", async (t) => {
  rewrite(16, { version: 0 });
  // The count reads the first table before the artists and tracks, and the
  // second after them, so the edit lands in between.
  const start = await hold(t, "teal_site_cache");
  const counting = totals();
  await start.blocks();
  const albums = await hold(t, "teal_releases");
  await start.release();
  await albums.blocks();
  sql(writes(put("b", { artist: "Three" })));
  await albums.release();
  assert.deepEqual(await counting, { ...FOUR, releases: 3 });
  rewrite(16);
  assert.deepEqual(await totals(), { artists: 3, tracks: 4, releases: 3 });
});

test("all time saves counts that other periods reuse", async () => {
  sql(`DELETE FROM teal_site_cache WHERE key = '${KEY}'`);
  await totals("week");
  const week = saved();
  assert.deepEqual(await totals("all"), FOUR);
  const all = saved();
  assert.deepEqual(Object.keys(all).sort(), Object.keys(week).sort());
  assert.deepEqual({ ...all, countedAt: 0 }, { ...week, countedAt: 0 });
  rewrite(16, SAVED);
  assert.deepEqual(await totals(), reused());
});
