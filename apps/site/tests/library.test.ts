import assert from "node:assert/strict";
import { test } from "node:test";

import { searchText } from "../src/lib/dateRange.ts";
import { librarySearch, libraryTabs, rangeSearch } from "../src/lib/library.ts";

test("library links carry dates and drop the previous ranking", () => {
  const search = librarySearch({ range: "90d", tab: "artists" });
  assert.equal(search.tab, "artists");
  assert.deepEqual(rangeSearch(search), {
    range: "90d",
    from: undefined,
    to: undefined,
  });
  const from = "2026-03-01";
  const fixed = librarySearch({ ...search, from }, { artist: "A" });
  assert.equal(fixed.range, undefined);
  assert.equal(fixed.from, from);
  assert.equal(fixed.tab, undefined);
});

test("only applicable rankings are available at each level", () => {
  const artist = { artist: "A" };
  const album = { ...artist, release: "1989" };
  assert.deepEqual(libraryTabs(artist), ["listens", "albums", "tracks"]);
  assert.deepEqual(libraryTabs(album), ["listens", "tracks"]);
  assert.deepEqual(libraryTabs({ ...album, track: "B" }), ["listens"]);
  assert.equal(searchText(1989), album.release);
});
