import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Pencil } from "lucide-react";

import { getPlays, type PlaysFilter, type PlaysWithProfiles } from "~/lib/api";
import { useOwns } from "~/lib/auth";
import {
  displayName,
  formatDateTime,
  formatDay,
  formatTime,
  profilePath,
  timeAgo,
} from "~/lib/format";
import { withDetails } from "~/lib/matching";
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
  onOthers,
  onSaved,
  onEditing,
}: {
  play: Play;
  onChange: (play: Play | null) => void;
  onOthers?: (uris: string[], next: Play) => void;
  onSaved?: () => void;
  onEditing?: (open: boolean) => void;
}) {
  const owns = useOwns(play.did);
  const [editing, setEditing] = useState(false);
  const open = owns && editing;
  useEffect(() => {
    if (!open) return;
    onEditing?.(true);
    return () => onEditing?.(false);
    // Only for opening and closing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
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
      {open && (
        <PlayEditor
          play={play}
          onClose={() => setEditing(false)}
          onDone={(next) => {
            setEditing(false);
            onChange(next);
          }}
          onOthers={onOthers}
          onSaved={onSaved}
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
  showTime,
  onOthers,
  onSaved,
  onEditing,
}: {
  play: Play;
  profiles?: Profiles;
  className?: string;
  /** Shows the time of day instead of how long ago, for lists under a day. */
  showTime?: boolean;
  /** Called with the edited play, or null once it's deleted. */
  onChange?: (play: Play | null) => void;
  /** Called with the URIs of other plays given the same details as `next`. */
  onOthers?: (uris: string[], next: Play) => void;
  /** Called once for each save, deletion or run through other plays. */
  onSaved?: () => void;
  /** Called as the row's editor opens and closes. It goes if the row does. */
  onEditing?: (open: boolean) => void;
}) {
  const profile = profiles?.[play.did];
  const artist = play.artists[0];

  return (
    <li className={`flex items-center gap-3 py-2 ${className}`}>
      <Cover
        key={play.releaseMbId ?? play.coverMbId}
        releaseMbId={play.releaseMbId ?? play.coverMbId}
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
          {onChange && (
            <EditButton
              play={play}
              onChange={onChange}
              onOthers={onOthers}
              onSaved={onSaved}
              onEditing={onEditing}
            />
          )}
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
              {showTime && play.playedTime
                ? formatTime(play.playedTime)
                : timeAgo(play.playedTime)}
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
  byDay,
  onEdit,
  empty = "No listens yet.",
}: {
  initial: PlaysWithProfiles;
  filter?: PlaysFilter;
  showPeople?: boolean;
  /** Puts the plays under a heading for each of the viewer's local days. Only for lists the browser loads. */
  byDay?: boolean;
  /**
   * Called once plays have been edited or deleted. A run through many calls it
   * at its end, with its outcome still open: this list has to stay mounted.
   */
  onEdit?: () => void;
  empty?: string;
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

  const changeOthers = (uris: string[], next: Play) =>
    setPages((current) =>
      current.map((page) => ({
        ...page,
        plays: page.plays.map((play) =>
          uris.includes(play.uri) ? withDetails(play, next) : play,
        ),
      })),
    );

  // Newest first already, so each day's plays are next to each other.
  const groups: [string, Play[]][] = byDay ? [] : [["", plays]];
  if (byDay)
    for (const play of plays) {
      const day = formatDay(play.playedTime);
      const group = groups.at(-1);
      if (group?.[0] === day) group[1].push(play);
      else groups.push([day, [play]]);
    }

  if (plays.length === 0) return <Empty>{empty}</Empty>;

  return (
    <>
      {groups.map(([day, plays]) => (
        <section key={day} className="not-first:mt-5">
          {day && (
            <h4 className="border-b border-neutral-400/15 pb-1.5 text-sm font-semibold">
              {day}
            </h4>
          )}
          <ul className="divide-y divide-neutral-400/15">
            {plays.map((play) => (
              <PlayRow
                key={play.uri}
                play={play}
                profiles={profiles}
                showTime={byDay}
                onChange={(next) => change(play.uri, next)}
                onOthers={changeOthers}
                onSaved={onEdit}
              />
            ))}
          </ul>
        </section>
      ))}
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
