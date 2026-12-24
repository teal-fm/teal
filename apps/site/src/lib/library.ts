import {
  dateRangeOf,
  DEFAULT_PRESET,
  presetOf,
  type DateRange,
  type Preset,
} from "./dateRange.ts";
import type { Music } from "./types.ts";

export type LibraryTab = "listens" | "artists" | "albums" | "tracks";

/** Fixed days when from or to is set, otherwise a preset; defaults are left out. */
export interface LibrarySearch extends DateRange {
  range?: Preset;
  tab?: LibraryTab;
}

/** What a library narrowed to `music` can list. */
export function libraryTabs(music?: Music): LibraryTab[] {
  if (!music) return ["listens", "artists", "albums", "tracks"];
  if (music.track) return ["listens"];

  return music.release
    ? ["listens", "tracks"]
    : ["listens", "albums", "tracks"];
}

/** Reads a library page's search. `music` is any of the kind the page is about. */
export function librarySearch(
  search: Record<string, unknown>,
  music?: Music,
): LibrarySearch {
  const days = dateRangeOf(search);
  const range = presetOf(search.range);
  const tab = libraryTabs(music).find((name) => name === search.tab);

  // Left out, a key would keep whatever the URL has; undefined replaces it.
  return {
    from: days.from,
    to: days.to,
    range: days.from || days.to || range === DEFAULT_PRESET ? undefined : range,
    tab: tab === "listens" ? undefined : tab,
  };
}

/** The part of the search that links between a library's pages keep. */
export const rangeSearch = ({ from, to, range }: LibrarySearch) => ({
  from,
  to,
  range,
});
