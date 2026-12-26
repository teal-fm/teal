/**
 * Checks that getMusicStats answers a period the same way whether or not it can
 * take the names, cover and total from a cached all-time answer, and when it
 * may. It writes plays and edits the cache, so point it at a throwaway
 * HappyView with the scripts synced. PSQL is a command that reaches its database:
 *
 *   HAPPYVIEW_CLIENT_KEY=... HAPPYVIEW_CLIENT_SECRET=... \
 *     PSQL="docker compose -f happyview/compose.yaml exec -T postgres psql -U happyview" \
 *     node --test happyview/musicStats.test.ts
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { beforeEach, test } from "node:test";

import type { Music, MusicStats } from "../src/lib/types.ts";

const baseUrl = process.env.HAPPYVIEW_URL ?? "http://127.0.0.1:3010";
const MAX_AGE = 900;

const [psql, ...psqlArgs] = (process.env.PSQL ?? "").split(" ");
assert.ok(psql, "Set PSQL to a command that reaches a throwaway database.");

function sql(statements: string) {
  return execFileSync(
    psql,
    [...psqlArgs, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
    { input: statements, encoding: "utf8" },
  ).trim();
}

async function stats(music: Music, params: Record<string, string> = {}) {
  // HappyView doesn't read "+" as a space.
  const search = Object.entries({ ...music, ...params })
    .map(([key, value]) => `${key}=${encodeURIComponent(value ?? "")}`)
    .join("&");
  const response = await fetch(
    `${baseUrl}/xrpc/fm.teal.site.getMusicStats?${search}`,
    {
      headers: {
        "X-Client-Key": process.env.HAPPYVIEW_CLIENT_KEY ?? "",
        "X-Client-Secret": process.env.HAPPYVIEW_CLIENT_SECRET ?? "",
      },
    },
  );
  assert.equal(response.status, 200);

  return (await response.json()) as MusicStats;
}

// New names each run, so earlier runs' plays don't count.
const run = Date.now().toString(36);
const artist = `Band ${run}`;
const album = `Record ${run}`;
const mix = `Mix ${run}`;

const pages: Record<string, Music> = {
  artist: { artist },
  track: { artist, track: "Song 1" },
  "track on an album": { artist, track: "Song 1", release: album },
  album: { artist, release: album },
  compilation: { artist: "Various Artists", release: mix },
};

await stats({ artist }); // Creates the tables on a new HappyView.
sql(`
  -- 12 listeners and 12 tracks, so each list has a second page. Half the plays
  -- are too old for the week, and spelled in a way that most plays aren't.
  INSERT INTO teal_listens (did, rkey, stable, played_at, track, artist, release_name, release_mbid)
  SELECT 'did:plc:${run}' || l, '${run}-' || l || '-' || t || '-' || old, true,
    extract(epoch FROM now())::bigint - 3600 - old * 8640000 - t, 'Song ' || t,
    CASE WHEN old = 1 AND l > 6 THEN upper('${artist}') ELSE '${artist}' END, '${album}',
    CASE WHEN l > 3 THEN 'mbid:00000000-0000-4000-8000-000000000001' END
  FROM generate_series(1, 12) l, generate_series(1, 12) t, generate_series(0, 1) old;
  -- Six artists with a track each, three of them too long ago for the week.
  INSERT INTO teal_listens (did, rkey, stable, played_at, track, artist, release_name)
  SELECT 'did:plc:${run}' || l, '${run}-mix-' || l || '-' || a, true,
    extract(epoch FROM now())::bigint - 3600 - (a % 2) * 8640000 - a,
    'Tune ' || a, 'Guest ' || a || ' ${run}', '${mix}'
  FROM generate_series(1, 12) l, generate_series(1, 6) a;
`);

const ours = `key LIKE 'music:%${run}%' AND key NOT LIKE 'music:album:%'`;
const everFirstPage = `${ours} AND key LIKE 'music:all' || chr(31) || '10' || chr(31) || '0' || chr(31) || '%'`;

/** Marks the cached all-time answer, so an answer that used it can be told apart. */
const mark = (total = 5000) =>
  sql(`UPDATE teal_site_cache SET value = (value::jsonb || jsonb_build_object(
    'releaseMbId', 'marked', 'totalPlays', ${total}))::text WHERE ${everFirstPage}`);
const age = (seconds: number) =>
  sql(
    `UPDATE teal_site_cache SET computed_at = floor(extract(epoch FROM now())) - ${seconds} WHERE ${everFirstPage}`,
  );

beforeEach(() => {
  sql(`DELETE FROM teal_site_cache WHERE ${ours}`);
});

const requests: Record<string, Record<string, string>> = {
  day: { period: "day" },
  week: { period: "week" },
  month: { period: "month" },
  year: { period: "year" },
  "week, more": { period: "week", offset: "10" },
  "all time, more": { period: "all", offset: "10" },
};

for (const [page, music] of Object.entries(pages))
  for (const [name, params] of Object.entries(requests))
    test(`${page}, ${name}`, async () => {
      const alone = await stats(music, params);
      assert.ok(alone.totalPlays > 0 && alone.totalPlays >= alone.plays);
      assert.ok(alone.plays > 0 && alone.artist);
      if (params.period === "week") assert.ok(alone.totalPlays > alone.plays);
      if (page === "compilation") {
        assert.equal(alone.artist, "Various Artists");
        assert.equal(alone.creditOnly, true);
      } else assert.equal(alone.artist, artist);
      if (params.offset && !music.track)
        assert.equal(alone.listeners.length, 2);

      // Fresh: the same answer, taken from the all-time one.
      sql(`DELETE FROM teal_site_cache WHERE ${ours}`);
      await stats(music);
      assert.deepEqual(await stats(music, params), alone);

      sql(`DELETE FROM teal_site_cache WHERE ${ours}`);
      await stats(music);
      mark();
      age(MAX_AGE - 30);
      assert.deepEqual(await stats(music, params), {
        ...alone,
        releaseMbId: "marked",
        totalPlays: 5000,
      });

      // Expired: worked out again.
      sql(`DELETE FROM teal_site_cache WHERE ${ours}`);
      await stats(music);
      mark();
      age(MAX_AGE + 1);
      assert.deepEqual(await stats(music, params), alone);
    });

test("the total is never less than the period's plays", async () => {
  await stats({ artist });
  mark(1);
  const week = await stats({ artist }, { period: "week" });
  assert.ok(week.plays > 1);
  assert.equal(week.totalPlays, week.plays);
});

test("names match in any case", async () => {
  await stats({ artist: artist.toUpperCase() });
  mark();
  const week = await stats({ artist: artist.toLowerCase() }, { period: "week" });
  assert.equal(week.releaseMbId, "marked");
  assert.equal(week.artist, artist);
});

test("only the same music's all-time first page is used", async () => {
  await stats({ artist, track: "Song 1" });
  mark();
  const week = await stats({ artist }, { period: "week" });
  assert.notEqual(week.releaseMbId, "marked");
  const other = await stats({ artist, track: "Song 2" }, { period: "week" });
  assert.notEqual(other.releaseMbId, "marked");
});

test("a borrowed answer isn't borrowed from again", async () => {
  await stats({ artist });
  mark();
  await stats({ artist }, { period: "week" });
  await stats({ artist }, { offset: "10" });
  age(MAX_AGE + 1);

  // Both answers above are still fresh and marked.
  const month = await stats({ artist }, { period: "month" });
  assert.notEqual(month.releaseMbId, "marked");
  const more = await stats({ artist }, { period: "week", offset: "10" });
  assert.notEqual(more.releaseMbId, "marked");
  assert.notEqual((await stats({ artist })).releaseMbId, "marked");
});

test("borrowing doesn't renew the all-time answer", async () => {
  await stats({ artist });
  age(600);
  const computedAt = () =>
    sql(`SELECT computed_at FROM teal_site_cache WHERE ${everFirstPage}`);
  const before = computedAt();
  assert.ok(before);
  await stats({ artist }, { period: "week" });
  assert.equal(computedAt(), before);
});

test("music nobody has played has no total, and isn't kept", async () => {
  const music = { artist: `Nobody ${run}` };
  for (const period of ["all", "week"]) {
    const nothing = await stats(music, { period });
    assert.equal(nothing.totalPlays, 0);
    assert.equal(nothing.artist, undefined);
  }
  assert.equal(sql(`SELECT count(*) FROM teal_site_cache WHERE ${ours}`), "0");
});
