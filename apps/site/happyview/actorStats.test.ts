/**
 * Checks that getActorStats' counts match what paging each ranking to its end
 * finds. Needs a running HappyView with the scripts synced and accounts whose
 * plays aren't changing, so it isn't part of `pnpm test`:
 *
 *   HAPPYVIEW_CLIENT_KEY=... HAPPYVIEW_CLIENT_SECRET=... TEST_DIDS=did:plc:...,did:plc:... \
 *     node --test happyview/actorStats.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ActorStats } from "../src/lib/types.ts";

const baseUrl = process.env.HAPPYVIEW_URL ?? "http://127.0.0.1:3010";
const PAGE = 50;

async function stats(did: string, period: string, offset: number) {
  const search = new URLSearchParams({
    did,
    period,
    limit: String(PAGE),
    offset: String(offset),
  });
  const response = await fetch(
    `${baseUrl}/xrpc/fm.teal.site.getActorStats?${search}`,
    {
      headers: {
        "X-Client-Key": process.env.HAPPYVIEW_CLIENT_KEY ?? "",
        "X-Client-Secret": process.env.HAPPYVIEW_CLIENT_SECRET ?? "",
      },
    },
  );
  assert.equal(response.status, 200);

  return (await response.json()) as ActorStats;
}

/** Every ranking's length, found the way "Load more" would. */
async function lengths(did: string, period: string) {
  const found = { artists: 0, tracks: 0, releases: 0 };
  for (let offset = 0; ; offset += PAGE) {
    const page = await stats(did, period, offset);
    // Only the first page counts anything.
    if (offset > 0)
      assert.deepEqual(
        Object.keys(page).filter((key) =>
          /^total(Artists|Tracks|Releases)$|Count$/.test(key),
        ),
        [],
      );
    const sizes = [page.artists, page.tracks, page.releases].map(
      (rows) => rows.length ?? 0,
    );
    found.artists += sizes[0];
    found.tracks += sizes[1];
    found.releases += sizes[2];
    if (Math.max(...sizes) < PAGE) return found;
  }
}

const dids = process.env.TEST_DIDS?.split(",") ?? [];
assert.ok(dids.length, "Set TEST_DIDS to the accounts to check.");

for (const did of dids) {
  test(`counts match the rankings for ${did}`, async () => {
    // A period first: it counts all time on its own rather than from the ranking.
    const year = await stats(did, "year", 0);
    const all = await stats(did, "all", 0);
    const [ever, lastYear] = await Promise.all([
      lengths(did, "all"),
      lengths(did, "year"),
    ]);

    for (const { totalArtists, totalTracks, totalReleases } of [year, all])
      assert.deepEqual(
        { artists: totalArtists, tracks: totalTracks, releases: totalReleases },
        ever,
      );
    assert.deepEqual(
      {
        artists: year.artistCount,
        tracks: year.trackCount,
        releases: year.releaseCount,
      },
      lastYear,
    );
  });
}
