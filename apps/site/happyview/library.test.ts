/**
 * Checks that an artist's, album's or track's library page counts what the
 * ranking that links to it does, for the same range, in its total, its chart and
 * its listens. Needs what actorStats.test.ts does; one of the accounts should
 * have a compilation and an album with guests, or the last test fails:
 *
 *   HAPPYVIEW_CLIENT_KEY=... HAPPYVIEW_CLIENT_SECRET=... TEST_DIDS=did:plc:...,did:plc:... \
 *     node --test happyview/library.test.ts
 *
 * TEST_ALL=1 checks every album rather than some of each ranking.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  ActorHistory,
  ActorStats,
  Music,
  Play,
  PlaysPage,
} from "../src/lib/types.ts";

const baseUrl = process.env.HAPPYVIEW_URL ?? "http://127.0.0.1:3010";
const PAGE = 50;

type Params = Record<string, string | number | undefined>;

async function query<T>(name: string, params: Params, retries = 5): Promise<T> {
  const search = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(value ?? "")}`)
    .join("&");
  const response = await fetch(
    `${baseUrl}/xrpc/fm.teal.site.${name}?${search}`,
    {
      headers: {
        "X-Client-Key": process.env.HAPPYVIEW_CLIENT_KEY ?? "",
        "X-Client-Secret": process.env.HAPPYVIEW_CLIENT_SECRET ?? "",
      },
    },
  );
  // HappyView allows each client so many requests a second.
  if (response.status === 429 && retries > 0) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return query(name, params, retries - 1);
  }
  assert.equal(response.status, 200, `${name}?${search}`);

  return (await response.json()) as T;
}

const list = <T>(rows: T[]) => (Array.isArray(rows) ? rows : []);

interface Entry {
  music: Music;
  plays: number;
  creditOnly?: boolean;
}

/** Entries that have a page: ones without an artist aren't linked. */
const entriesOf = (stats: ActorStats): Entry[] => [
  ...list(stats.artists).map(({ name, plays }) => ({
    music: { artist: name },
    plays,
  })),
  ...list(stats.releases).flatMap(
    ({ artist, releaseName, plays, creditOnly }) =>
      artist
        ? [{ music: { artist, release: releaseName }, plays, creditOnly }]
        : [],
  ),
  ...list(stats.tracks).flatMap(({ artist, trackName, plays }) =>
    artist ? [{ music: { artist, track: trackName }, plays }] : [],
  ),
];

/** Runs a few at a time, as HappyView has few database connections. */
async function each<T>(items: T[], run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift())
        await run(item);
    }),
  );
}

/** Every ranking to its end. */
async function ranking(range: Params) {
  const page = (offset: number) =>
    query<ActorStats>("getActorStats", {
      period: "all",
      ...range,
      limit: PAGE,
      offset,
    });
  const first = await page(0);
  const longest = Math.max(
    first.artistCount ?? 0,
    first.trackCount ?? 0,
    first.releaseCount ?? 0,
  );
  const entries = entriesOf(first);
  await each(
    Array.from({ length: Math.ceil(longest / PAGE) - 1 }, (_, i) => i + 1),
    async (i) => {
      entries.push(...entriesOf(await page(i * PAGE)));
    },
  );

  return entries;
}

async function playsOf(range: Params, music: Music) {
  const plays: Play[] = [];
  let cursor: string | undefined;
  do {
    const page: PlaysPage = await query("getPlays", {
      ...range,
      ...music,
      library: "true",
      limit: 100,
      cursor,
    });
    assert.deepEqual(page.music, music);
    plays.push(...list(page.plays));
    cursor = page.cursor;
  } while (cursor);

  return plays;
}

const day = (daysAgo: number) =>
  `${new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`;

const dids = process.env.TEST_DIDS?.split(",") ?? [];
assert.ok(dids.length, "Set TEST_DIDS to the accounts to check.");

let compilations = 0;
let guestAlbums = 0;

for (const did of dids)
  for (const [name, range] of Object.entries({
    "90 days": { did, since: day(90), until: day(0) },
    "a year": { did, since: day(365), until: day(0) },
    "all time": { did, until: day(0) },
  }))
    test(`${did}: pages count what ${name}'s rankings do`, async (t) => {
      const all = await ranking(range);
      const every = Math.ceil(all.length / 150);
      const some = all.filter(({ creditOnly, music }, i) =>
        process.env.TEST_ALL ? music.release : i % every === 0 || creditOnly,
      );
      const wrong: unknown[] = [];

      await each(some, async ({ music, plays, creditOnly }) => {
        const [stats, history] = await Promise.all([
          query<ActorStats>("getActorStats", {
            period: "all",
            ...range,
            ...music,
            limit: PAGE,
          }),
          query<ActorHistory>("getActorHistory", {
            ...range,
            ...music,
            timeZone: "Europe/Paris",
          }),
        ]);
        assert.deepEqual(stats.music, music);
        assert.deepEqual(history.music, music);
        const found: Record<string, number> = {
          stats: stats.plays,
          history: history.plays,
        };
        if (plays <= 300) {
          const listens = await playsOf(range, music);
          found.listens = listens.length;
          if (music.release) {
            if (creditOnly) {
              compilations++;
              // Keep the album URL, but narrow it to a contributing track's
              // second. That artist alone may no longer form a compilation.
              const since = listens[0]?.playedTime;
              assert.ok(since);
              const until = new Date(Date.parse(since) + 1000)
                .toISOString()
                .replace(".000Z", "Z");
              const single = await playsOf({ did, since, until }, music);
              assert.ok(single.some((play) => play.uri === listens[0].uri));
            } else if (
              listens.some(
                ({ artists }) =>
                  artists[0]?.toLowerCase() !== music.artist.toLowerCase(),
              )
            )
              guestAlbums++;
          }
        }
        // What the page ranks counts the same on its own page too.
        const [album] = list(stats.releases);
        if (album?.artist) {
          const page = await query<ActorStats>("getActorStats", {
            period: "all",
            ...range,
            artist: album.artist,
            release: album.releaseName,
          });
          if (page.plays !== album.plays)
            wrong.push({ music, album, page: page.plays });
        }
        const [track] = list(stats.tracks);
        if (track?.artist) {
          const page = await query<ActorStats>("getActorStats", {
            period: "all",
            ...range,
            artist: track.artist,
            track: track.trackName,
            release: music.release,
          });
          if (page.plays !== track.plays)
            wrong.push({ music, track, page: page.plays });
        }
        if (Object.values(found).some((count) => count !== plays))
          wrong.push({ music, plays, found });
      });

      t.diagnostic(`${some.length} of ${all.length} entries`);
      assert.deepEqual(wrong, []);
    });

test("a compilation and an album with guests were among them", (t) => {
  t.diagnostic(`${compilations} compilations, ${guestAlbums} with guests`);
  assert.ok(compilations > 0);
  assert.ok(guestAlbums > 0);
});
