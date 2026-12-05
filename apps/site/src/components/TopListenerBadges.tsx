import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Crown } from "lucide-react";

import { getTopListenerArtists } from "~/lib/api";
import { count, plural } from "~/lib/format";
import type { TopListenerArtist, TopListenerArtists } from "~/lib/types";

/** Shown up front; the rest wait for "View all". */
const SHOWN = 3;
/** Past this many, a tally leads the badges. */
const TALLY_FROM = 11;

function Badge({ artist }: { artist: TopListenerArtist }) {
  return (
    <Link
      to="/artist/$artist"
      params={{ artist: artist.name }}
      title={`#1 listener of ${artist.name}: ${plural(artist.plays, "listen")} of ${count(artist.totalPlays)}, from ${plural(artist.listeners, "listener")}`}
      className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-400/10 py-1 pl-2.5 pr-3 text-sm transition-colors hover:bg-amber-400/20"
    >
      <Crown
        aria-hidden
        className="size-3.5 shrink-0 text-amber-600 dark:text-amber-300"
      />
      <span className="font-semibold text-amber-800 dark:text-amber-200">
        #1
      </span>
      <span className="truncate font-medium">{artist.name}</span>
    </Link>
  );
}

/**
 * The artists someone is the all-time #1 listener of: the three most popular,
 * then all of them on request. Key it by DID so a new profile starts fresh.
 */
export function TopListenerBadges({
  did,
  initial,
}: {
  did: string;
  initial: TopListenerArtists;
}) {
  const [all, setAll] = useState<TopListenerArtist[]>();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const total = initial.count;
  if (total === 0) return null;

  async function toggle() {
    if (open || all) {
      setOpen(!open);
      return;
    }
    setLoading(true);
    setFailed(false);
    try {
      const result = await getTopListenerArtists({ data: { did } });
      if (!result) throw new Error("unavailable");
      setAll(result.artists);
      setOpen(true);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  const shown = open && all ? all : initial.artists.slice(0, SHOWN);

  return (
    <section
      aria-label={`#1 listener of ${plural(total, "artist")}`}
      className="mb-8 flex flex-wrap items-center gap-2"
    >
      {total >= TALLY_FROM && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 py-1 pl-2.5 pr-3 text-sm font-semibold text-white dark:bg-amber-400 dark:text-amber-950">
          <Crown aria-hidden className="size-3.5" />
          #1 for {count(total)} artists
        </span>
      )}
      {shown.map((artist) => (
        <Badge key={artist.name} artist={artist} />
      ))}
      {total > SHOWN && (
        <button
          type="button"
          onClick={toggle}
          disabled={loading}
          aria-expanded={open}
          className="rounded-full px-3 py-1 text-sm text-neutral-600 transition-colors hover:bg-black/5 disabled:opacity-60 dark:text-teal-100/60 dark:hover:bg-white/10"
        >
          {loading
            ? "Loading…"
            : open
              ? "Show fewer"
              : total >= TALLY_FROM
                ? "View all"
                : `+${count(total - SHOWN)} more`}
        </button>
      )}
      {failed && (
        <span role="status" className="text-sm text-red-700 dark:text-red-300">
          Couldn't load the rest. Try again?
        </span>
      )}
    </section>
  );
}
