import { useState } from "react";

import {
  getMoreLibraryStats,
  LIBRARY_PAGE,
  type LibraryQuery,
  type Ranking,
} from "~/lib/api";
import { count, plural, sameName } from "~/lib/format";
import type { LibrarySearch } from "~/lib/library";
import type {
  ActorStats,
  ArtistStat,
  Music,
  ReleaseStat,
  TrackStat,
} from "~/lib/types";
import { Empty } from "./Card";
import { Cover } from "./Cover";
import { LibraryLink } from "./MusicLinks";

type Item = ArtistStat | TrackStat | ReleaseStat;

const keyOf = (item: Item) =>
  "name" in item
    ? item.name
    : `${"trackName" in item ? item.trackName : item.releaseName}\u0000${item.artist}`;

function Name({
  item,
  library,
  music,
}: {
  item: Item;
  library: { handle: string; search: LibrarySearch };
  music?: Music;
}) {
  const { artist } = "name" in item ? { artist: item.name } : item;
  // Each opens on what was counted here: from an album, a track's plays on it.
  const link = (name: string, of: Omit<Music, "artist">) =>
    artist ? (
      <LibraryLink {...library} music={{ artist, ...of }}>
        {name}
      </LibraryLink>
    ) : (
      name
    );
  if ("name" in item)
    return (
      <span className="min-w-0 truncate font-medium">
        {link(item.name, {})}
      </span>
    );

  return (
    <>
      <Cover releaseMbId={item.releaseMbId} size={36} />
      <span className="min-w-0">
        <span className="block truncate font-medium">
          {"trackName" in item
            ? link(item.trackName, {
                track: item.trackName,
                release: music?.release,
              })
            : link(item.releaseName, { release: item.releaseName })}
        </span>
        {/* The page's own artist needn't be on every row. */}
        {artist && (!music || !sameName(artist, music.artist)) && (
          <span className="block truncate text-sm text-neutral-600 dark:text-teal-100/60">
            {"creditOnly" in item && item.creditOnly
              ? artist
              : link(artist, {})}
          </span>
        )}
      </span>
    </>
  );
}

/** A range's whole ranking of artists, albums or tracks, a page at a time. */
export function LibraryRanking({
  handle,
  search,
  range,
  kind,
  first,
  total,
}: {
  handle: string;
  /** The range in the URL, for the entries' links. */
  search: LibrarySearch;
  range: LibraryQuery;
  kind: Ranking;
  /** The first page, which the rest carry on from. */
  first: ActorStats;
  /** How long the ranking is; unknown from an older HappyView script. */
  total?: number;
}) {
  const hasMore = (page: number, loaded: number) =>
    page === LIBRARY_PAGE && (total === undefined || loaded < total);
  const [items, setItems] = useState<Item[]>(first[kind]);
  const [more, setMore] = useState(hasMore(items.length, items.length));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const most = items[0]?.plays ?? 1;

  async function loadMore() {
    setLoading(true);
    setError(false);
    try {
      const page = await getMoreLibraryStats({
        data: { ...range, only: kind, offset: items.length },
      });
      const next: Item[] = page[kind];
      // New listens can push an entry onto the next page as well.
      const known = new Set(items.map(keyOf));
      setItems([...items, ...next.filter((item) => !known.has(keyOf(item)))]);
      setMore(hasMore(next.length, items.length + next.length));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  if (items.length === 0)
    return (
      <Empty>
        {kind === "releases" && range.music
          ? "No albums by this artist in this date range."
          : "Nothing in this date range."}
      </Empty>
    );

  return (
    <>
      <ol>
        {items.map((item, i) => (
          <li key={keyOf(item)} className="flex items-center gap-3 py-1.5">
            <span className="min-w-5 shrink-0 text-right text-sm tabular-nums text-neutral-500 dark:text-teal-100/40">
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <Name
                item={item}
                library={{ handle, search }}
                music={range.music}
              />
            </div>
            <div className="flex w-24 shrink-0 items-center gap-2 sm:w-44">
              <span aria-hidden className="block flex-1">
                <span
                  style={{ width: `${(item.plays / most) * 100}%` }}
                  className="block h-3 min-w-0.5 rounded-r bg-teal-500/60 dark:bg-teal-400/60"
                />
              </span>
              <span
                title={plural(item.plays, "listen")}
                // As wide as the biggest count, so every bar has the same scale.
                style={{ minWidth: `${count(most).length}ch` }}
                className="text-right text-sm tabular-nums"
              >
                {count(item.plays)}
              </span>
            </div>
          </li>
        ))}
      </ol>
      {more && (
        <button
          type="button"
          onClick={loadMore}
          disabled={loading}
          className="mt-3 w-full rounded-full border border-teal-500/30 py-2 text-sm font-medium text-teal-700 transition hover:bg-teal-500/10 disabled:opacity-60 dark:text-teal-300"
        >
          {loading
            ? "Loading…"
            : error
              ? "Couldn't load more. Try again"
              : "Load more"}
        </button>
      )}
    </>
  );
}
