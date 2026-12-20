import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Pencil } from "lucide-react";

import { getPlays, type PlaysFilter, type PlaysWithProfiles } from "~/lib/api";
import { useOwns } from "~/lib/auth";
import {
  displayName,
  formatDateTime,
  profilePath,
  timeAgo,
} from "~/lib/format";
import { parseAtUri } from "~/lib/records";
import type { Play, Profiles } from "~/lib/types";
import { Avatar } from "./Avatar";
import { Empty } from "./Card";
import { Cover } from "./Cover";
import { AlbumLink, ArtistNames, TrackLink } from "./MusicLinks";
import { PlayEditor } from "./PlayEditor";

/** Where a play's own page lives: /listen/{did}/{rkey}. */
const listenParams = (play: Play) => ({
  actor: play.did,
  rkey: parseAtUri(play.uri).rkey,
});

/** Your own plays get an edit button; the rest of the row stays as it was. */
function EditButton({
  play,
  onChange,
}: {
  play: Play;
  onChange: (play: Play | null) => void;
}) {
  const owns = useOwns(play.did);
  const [editing, setEditing] = useState(false);
  if (!owns) return null;

  return (
    <>
      <button
        type="button"
        aria-label={`Edit ${play.trackName}`}
        title="Edit or delete"
        onClick={() => setEditing(true)}
        className="rounded-full p-1 text-neutral-500 transition hover:bg-teal-500/10 hover:text-teal-700 dark:text-teal-100/50 dark:hover:text-teal-200"
      >
        <Pencil aria-hidden className="size-3.5" />
      </button>
      {editing && (
        <PlayEditor
          play={play}
          onClose={() => setEditing(false)}
          onDone={(next) => {
            setEditing(false);
            onChange(next);
          }}
        />
      )}
    </>
  );
}

export function PlayRow({
  play,
  profiles,
  className = "",
  onChange,
}: {
  play: Play;
  profiles?: Profiles;
  className?: string;
  /** Called with the edited play, or null once it's deleted. */
  onChange?: (play: Play | null) => void;
}) {
  const profile = profiles?.[play.did];
  const artist = play.artists[0];

  return (
    <li className={`flex items-center gap-3 py-2 ${className}`}>
      <Cover
        key={play.releaseMbId ?? play.coverMbId}
        releaseMbId={play.releaseMbId ?? play.coverMbId}
        fallbackMbId={play.altCoverMbId}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">
          <TrackLink artist={artist} track={play.trackName} />
          {play.trackDiscriminant && (
            <span className="ml-1 text-xs text-neutral-500 dark:text-teal-100/50">
              ({play.trackDiscriminant})
            </span>
          )}
        </p>
        <p className="truncate text-sm text-neutral-600 dark:text-teal-100/60">
          <ArtistNames artists={play.artists} />
          {play.releaseName && (
            <>
              {" · "}
              <AlbumLink artist={artist} album={play.releaseName} />
              {play.releaseDiscriminant && (
                <span className="ml-1 text-xs text-neutral-500 dark:text-teal-100/50">
                  ({play.releaseDiscriminant})
                </span>
              )}
            </>
          )}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1 text-right">
        {profiles && (
          <Link
            to="/profile/$handle"
            params={{ handle: profilePath(profile, play.did) }}
            className="flex max-w-36 items-center gap-1.5 text-sm hover:underline sm:max-w-48"
          >
            <Avatar profile={profile} size={18} />
            <span className="truncate">{displayName(profile, play.did)}</span>
          </Link>
        )}
        <div className="flex items-center gap-1">
          {onChange && <EditButton play={play} onChange={onChange} />}
          <Link
            to="/listen/$actor/$rkey"
            params={listenParams(play)}
            className="text-xs text-neutral-500 hover:underline dark:text-teal-100/50"
          >
            <time
              dateTime={play.playedTime}
              title={
                play.playedTime ? formatDateTime(play.playedTime) : undefined
              }
              suppressHydrationWarning
            >
              {timeAgo(play.playedTime)}
            </time>
          </Link>
        </div>
      </div>
    </li>
  );
}

/** Plays with a "Load more" that pages through the rest; `filter` is what `initial` was loaded with. */
export function PlayList({
  initial,
  filter,
  showPeople,
}: {
  initial: PlaysWithProfiles;
  filter?: PlaysFilter;
  showPeople?: boolean;
}) {
  const [pages, setPages] = useState([initial]);
  const [source, setSource] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  // The loader hands over a new first page when the route's data changes.
  if (source !== initial) {
    setSource(initial);
    setPages([initial]);
  }

  const last = pages[pages.length - 1];
  const plays = pages.flatMap((page) => page.plays);
  const profiles = showPeople
    ? Object.assign({}, ...pages.map((page) => page.profiles))
    : undefined;

  async function more() {
    if (!last.cursor) return;
    setLoading(true);
    setError(false);
    try {
      const page = await getPlays({
        data: { ...filter, cursor: last.cursor },
      });
      setPages((current) => [...current, page]);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  const change = (uri: string, next: Play | null) =>
    setPages((current) =>
      current.map((page) => ({
        ...page,
        plays: next
          ? page.plays.map((play) => (play.uri === uri ? next : play))
          : page.plays.filter((play) => play.uri !== uri),
      })),
    );

  if (plays.length === 0) return <Empty>No listens yet.</Empty>;

  return (
    <>
      <ul className="divide-y divide-neutral-400/15">
        {plays.map((play) => (
          <PlayRow
            key={play.uri}
            play={play}
            profiles={profiles}
            onChange={(next) => change(play.uri, next)}
          />
        ))}
      </ul>
      {last.cursor && (
        <button
          type="button"
          onClick={more}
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
