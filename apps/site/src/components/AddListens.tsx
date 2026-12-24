import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";

import { useAuth } from "~/lib/auth";
import { duration, plural, profilePath } from "~/lib/format";
import {
  listenOf,
  saveListens,
  startTimes,
  UNKNOWN_LENGTH,
  type ManualListen,
} from "~/lib/manualListens";
import { tracklist, type MbTracklist } from "~/lib/musicbrainz";
import { SignInForm } from "./Account";
import { BackToSearch, Found, useMusicBrainz } from "./AlbumPicker";
import { Card } from "./Card";
import { Cover } from "./Cover";

const link = "text-teal-700 hover:underline dark:text-teal-300";
const button =
  "rounded-full bg-teal-600 px-5 py-2 text-sm font-medium text-white transition hover:bg-teal-700 disabled:opacity-60";

/** Listens on their way to the account, fixed so that a retry sends the same ones. */
interface Batch {
  trackIds: string[];
  listens: ManualListen[];
  saved: number;
  state: "saving" | "stopped" | "done";
  /** Why it stopped. */
  message?: string;
}

/** The last step: which tracks, when, and saving them. */
export function AddListens({ releaseId }: { releaseId: string }) {
  const album = useMusicBrainz(releaseId, (signal) =>
    tracklist(releaseId, signal),
  );

  return (
    <Found {...album}>{(value) => <TrackPicker album={value} />}</Found>
  );
}

/** "9:41 PM", with the date when it isn't the same day as `day`. */
function clock(time: number, day: number) {
  const date = new Date(time);
  const sameDay = date.toDateString() === new Date(day).toDateString();

  return date.toLocaleString(undefined, {
    ...(sameDay ? {} : { month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** What a datetime-local input takes: this moment, in the local time zone. */
function localInput(time: number) {
  const date = new Date(time);

  return new Date(time - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function TrackPicker({ album }: { album: MbTracklist }) {
  const { auth, call } = useAuth();
  const tracks = album.discs.flatMap((disc) => disc.tracks);
  const [picked, setPicked] = useState(
    () => new Set(tracks.map((track) => track.id)),
  );
  const [mode, setMode] = useState<"finished" | "started">("finished");
  const [startedAt, setStartedAt] = useState("");
  // "Just now" keeps up with the clock until the first try at saving.
  const [now, setNow] = useState(() => Date.now());
  const [batch, setBatch] = useState<Batch>();
  const saving = useRef(false);

  const tried = batch !== undefined;
  const [frozen, setFrozen] = useState(false);
  useEffect(() => {
    if (frozen) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [frozen]);

  const chosen = tracks.filter((track) => picked.has(track.id));
  const at = mode === "finished" ? now : new Date(startedAt).getTime();
  const starts = Number.isNaN(at) ? [] : startTimes(chosen, mode, at);
  const startOf = new Map(chosen.map((track, i) => [track.id, starts[i]]));
  const first = starts[0];
  const last = starts.at(-1);
  const problem =
    chosen.length === 0
      ? "Pick at least one track."
      : first === undefined || last === undefined
        ? "Choose when you started."
        : new Date(first).getFullYear() < 2001
          ? "Listens can only go back to 2001."
          : last > Math.max(now, Date.now())
            ? "That would put some of these in the future. Start earlier, or untick what you haven't heard yet."
            : undefined;
  const unknown = chosen.filter((track) => !track.length).length;

  const toggle = (ids: string[], on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  async function save(next: Batch) {
    if (saving.current) return;
    saving.current = true;
    setFrozen(true);
    let current: Batch = { ...next, state: "saving", message: undefined };
    setBatch(current);
    const message = await saveListens(
      next.listens,
      next.saved,
      (input) => call("fm.teal.site.createPlays", input),
      (saved) => {
        current = { ...current, saved };
        setBatch(current);
      },
    );
    setBatch({ ...current, state: message ? "stopped" : "done", message });
    saving.current = false;
  }

  const start = () =>
    save({
      trackIds: chosen.map((track) => track.id),
      listens: chosen.map((track, i) => listenOf(album, track, starts[i])),
      saved: 0,
      state: "saving",
    });

  const savedIds = new Set(batch?.trackIds.slice(0, batch.saved));

  if (batch?.state === "done") {
    return (
      <Card title={`Added ${plural(batch.saved, "listen")}`}>
        <div role="status" className="flex items-center gap-4">
          <Cover releaseMbId={album.id} size={64} />
          <p className="min-w-0">
            {batch.saved === 1 ? batch.listens[0].trackName : album.name} is in
            your listening history.
          </p>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          {auth.status === "signed-in" && (
            <Link
              to="/profile/$handle"
              params={{ handle: profilePath(auth.profile, auth.did) }}
              className={button}
            >
              See your listens
            </Link>
          )}
          <Link to="/add" className={`text-sm ${link}`}>
            Add another album
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <Card title={album.name} action={<BackToSearch />}>
        <div className="flex items-center gap-4">
          <Cover releaseMbId={album.id} size={80} />
          <div className="min-w-0 text-sm text-neutral-600 dark:text-teal-100/60">
            <p className="break-words text-base text-neutral-900 dark:text-white">
              {album.credit}
            </p>
            <p className="break-words">{album.details.join(" · ")}</p>
            {album.albumId && (
              <Link
                to="/add"
                search={{ album: album.albumId }}
                className={link}
              >
                Other editions
              </Link>
            )}
          </div>
        </div>
      </Card>

      <Card title="When did you listen?">
        <fieldset disabled={tried} className="flex flex-col gap-2.5">
          <legend className="sr-only">When did you listen?</legend>
          <label className="flex items-center gap-2.5">
            <input
              type="radio"
              name="when"
              checked={mode === "finished"}
              onChange={() => setMode("finished")}
              className="size-4 accent-teal-600"
            />
            I just finished
          </label>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label className="flex items-center gap-2.5">
              <input
                type="radio"
                name="when"
                checked={mode === "started"}
                onChange={() => {
                  setMode("started");
                  // Somewhere sensible to adjust from: as if it just finished.
                  if (!startedAt && first) setStartedAt(localInput(first));
                }}
                className="size-4 accent-teal-600"
              />
              I started at
            </label>
            {mode === "started" && (
              <input
                type="datetime-local"
                aria-label="Date and time you started"
                value={startedAt}
                min="2001-01-01T00:00"
                max={localInput(now)}
                onChange={(event) => setStartedAt(event.target.value)}
                className="rounded-lg border border-neutral-400/30 bg-white/70 px-3 py-1.5 text-sm outline-none transition focus:border-teal-500 focus:ring-4 focus:ring-teal-500/20 disabled:opacity-60 dark:bg-gray-950/60 dark:[color-scheme:dark]"
              />
            )}
          </div>
        </fieldset>
      </Card>

      <Card
        title="Tracks"
        badge={
          <span className="text-sm text-neutral-600 dark:text-teal-100/60">
            {chosen.length} of {tracks.length}
          </span>
        }
        action={
          !tried && (
            <button
              type="button"
              onClick={() =>
                toggle(
                  tracks.map((track) => track.id),
                  chosen.length < tracks.length,
                )
              }
              className={`shrink-0 text-sm ${link}`}
            >
              {chosen.length < tracks.length ? "Select all" : "Select none"}
            </button>
          )
        }
      >
        <fieldset disabled={tried} className="min-w-0">
          <legend className="sr-only">Tracks you listened to</legend>
          {album.discs.map((disc, d) => (
            <div key={disc.name} className={d > 0 ? "mt-5" : undefined}>
              {album.discs.length > 1 && (
                <DiscToggle
                  name={disc.name}
                  picked={
                    disc.tracks.filter((track) => picked.has(track.id)).length
                  }
                  total={disc.tracks.length}
                  onChange={(on) =>
                    toggle(
                      disc.tracks.map((track) => track.id),
                      on,
                    )
                  }
                />
              )}
              <ul className="divide-y divide-neutral-400/15">
                {disc.tracks.map((track) => {
                  const time = startOf.get(track.id);
                  return (
                    <li key={track.id}>
                      <label className="flex items-center gap-3 py-2">
                        <input
                          type="checkbox"
                          checked={picked.has(track.id)}
                          onChange={(event) =>
                            toggle([track.id], event.target.checked)
                          }
                          className="size-4 shrink-0 accent-teal-600"
                        />
                        <span className="w-7 shrink-0 text-right text-sm tabular-nums text-neutral-500 dark:text-teal-100/50">
                          {track.number}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words">
                            {track.name}
                          </span>
                          <span className="block break-words text-sm text-neutral-600 dark:text-teal-100/60">
                            {[
                              track.credit !== album.credit && track.credit,
                              track.length
                                ? duration(track.length / 1000)
                                : "Unknown length",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        <span className="shrink-0 text-right text-sm tabular-nums text-neutral-600 dark:text-teal-100/60">
                          {savedIds.has(track.id) ? (
                            <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-300">
                              <Check aria-hidden className="size-4" /> Saved
                            </span>
                          ) : (
                            time !== undefined &&
                            first !== undefined && (
                              <time dateTime={new Date(time).toISOString()}>
                                {clock(time, first)}
                              </time>
                            )
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </fieldset>
      </Card>

      <div className="sticky bottom-0 -mx-4 border-t border-neutral-400/20 bg-white/90 px-4 py-4 backdrop-blur sm:mx-0 sm:rounded-t-xl sm:border-x sm:px-5 dark:bg-gray-950/90">
        {!tried && (
          <p
            aria-live="polite"
            className="mb-3 text-sm text-neutral-600 dark:text-teal-100/60"
          >
            {problem ??
              `Played ${clock(first as number, now)} to ${clock((last as number) + (chosen.at(-1)?.length ?? UNKNOWN_LENGTH), now)}.${
                unknown > 0
                  ? ` MusicBrainz doesn't know how long ${plural(unknown, "track")} ${unknown === 1 ? "is" : "are"}, so the times allow 3 minutes each.`
                  : ""
              }`}
          </p>
        )}
        {batch?.state === "stopped" && (
          <div role="alert" className="mb-3 text-sm">
            <p className="font-medium text-red-700 dark:text-red-300">
              {batch.message}
            </p>
            <p className="text-neutral-600 dark:text-teal-100/60">
              {batch.saved > 0
                ? `Saved ${batch.saved} of ${plural(batch.listens.length, "listen")}. Couldn't confirm the rest, from “${batch.listens[batch.saved].trackName}” on.`
                : "Couldn't confirm that any were saved."}{" "}
              {auth.status === "signed-in"
                ? "Trying again won't add anything twice."
                : "Once you're back, check your listens and add what's missing."}
            </p>
          </div>
        )}
        {auth.status !== "signed-in" ? (
          <SignInForm className="max-w-sm">
            Sign in again to carry on.
          </SignInForm>
        ) : !batch ? (
          <button
            type="button"
            onClick={() => void start()}
            disabled={problem !== undefined}
            className={button}
          >
            {chosen.length > 0
              ? `Add ${plural(chosen.length, "listen")}`
              : "Add listens"}
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <button
              type="button"
              onClick={() => void save(batch)}
              disabled={batch.state === "saving"}
              className={button}
            >
              {batch.state === "saving" ? (
                <span role="status">
                  Saving… {batch.saved} of {batch.listens.length}
                </span>
              ) : (
                "Try again"
              )}
            </button>
            {batch.state === "stopped" && (
              <button
                type="button"
                onClick={() => {
                  toggle([...savedIds], false);
                  setBatch(undefined);
                }}
                className={`text-sm ${link}`}
              >
                Make changes
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** A disc's heading, which ticks or unticks all of it. */
function DiscToggle({
  name,
  picked,
  total,
  onChange,
}: {
  name: string;
  picked: number;
  total: number;
  onChange: (on: boolean) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const some = picked > 0 && picked < total;
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);

  return (
    <label className="flex items-center gap-3 border-b border-neutral-400/25 pb-2 font-medium">
      <input
        ref={box}
        type="checkbox"
        checked={picked === total}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 shrink-0 accent-teal-600"
      />
      <span className="min-w-0 flex-1 break-words">{name}</span>
      <span className="shrink-0 text-sm font-normal text-neutral-600 dark:text-teal-100/60">
        {picked} of {total}
      </span>
    </label>
  );
}
