import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Ellipsis, Plus, Trash2, X } from "lucide-react";

import { useAuth } from "~/lib/auth";
import { formatDateTime, mbid } from "~/lib/format";
import { changesBetween } from "~/lib/matching";
import { recordingsByIsrc, releasesOf, type MbEntity } from "~/lib/musicbrainz";
import type { Play } from "~/lib/types";
import { MatchingEditor } from "./MatchingEditor";
import {
  MusicBrainzField,
  type MbLink,
  type MbSuggestion,
} from "./MusicBrainzField";

const field =
  "w-full rounded-lg border border-neutral-400/30 bg-white/70 px-3 py-2 text-sm outline-none transition focus:border-teal-500 focus:ring-4 focus:ring-teal-500/20 dark:bg-gray-950/60";
const label = "mb-1 block text-sm font-medium";

interface ArtistDraft {
  /** Keeps React's rows straight as artists come and go. */
  key: number;
  name: string;
  link?: MbLink;
}

let nextKey = 0;
const draft = (name: string, id?: string, linkName?: string): ArtistDraft => ({
  key: nextKey++,
  name,
  link: id ? { id, name: linkName } : undefined,
});

const linkOf = (value?: string): MbLink | undefined => {
  const id = mbid(value);
  return id ? { id } : undefined;
};

/** A text field's value when it's been edited; undefined leaves it as it is. */
const changed = (value: string, before = "") =>
  value === before ? undefined : value;

/**
 * Edits or deletes one of the signed-in person's plays, including which
 * MusicBrainz recording, release and artists it's linked to. `onDone` gets
 * the edited play, or null once it's deleted. The same edit can go to all their
 * other plays with the same details: `onOthers` gets those as they're updated.
 * `onSaved` is for whatever counts plays, and comes once per save, deletion or
 * run through the others, whose outcome can stay open long after.
 */
export function PlayEditor({
  play,
  onDone,
  onOthers,
  onSaved,
  onClose,
}: {
  play: Play;
  onDone: (play: Play | null) => void;
  /** Called with the URIs of other plays that now have the details of `next`. */
  onOthers?: (uris: string[], next: Play) => void;
  onSaved?: () => void;
  onClose: () => void;
}) {
  const { call } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [trackName, setTrackName] = useState(play.trackName);
  const [trackDiscriminant, setTrackDiscriminant] = useState(
    play.trackDiscriminant,
  );
  const [showTrackDiscriminant, setShowTrackDiscriminant] = useState(
    !!play.trackDiscriminant,
  );
  const [artists, setArtists] = useState<ArtistDraft[]>(() =>
    play.artists.length > 0
      ? play.artists.map((name, i) => draft(name, mbid(play.artistMbIds?.[i])))
      : [draft("")],
  );
  const [releaseName, setReleaseName] = useState(play.releaseName ?? "");
  const [releaseDiscriminant, setReleaseDiscriminant] = useState(
    play.releaseDiscriminant,
  );
  const [showReleaseDiscriminant, setShowReleaseDiscriminant] = useState(
    !!play.releaseDiscriminant,
  );
  const [recording, setRecording] = useState(() => linkOf(play.recordingMbId));
  const [release, setRelease] = useState(() => linkOf(play.releaseMbId));
  const [busy, setBusy] = useState<"save" | "delete">();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string>();
  /** How many other plays have the same details; a string says why that's unknown. */
  const [matches, setMatches] = useState<number | string>();
  const [updateAll, setUpdateAll] = useState(false);
  /** The edit to confirm for every matching play. */
  const [review, setReview] = useState<{
    next: Play;
    edit: object;
    count: number;
    match: string;
  }>();
  const finished = useRef<Play | undefined>(undefined);

  const findMatches = () =>
    call<{ count: number; match: string }>("fm.teal.site.updateMatchingPlays", {
      uri: play.uri,
      from: play,
    });

  useEffect(() => {
    dialog.current?.showModal();
    let current = true;
    findMatches().then(
      ({ count }) => current && setMatches(count),
      (cause) => current && setMatches(String(cause?.message ?? cause)),
    );
    return () => {
      current = false;
    };
    // Once per opening; saving counts again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(kind: "save" | "delete", action: () => Promise<void>) {
    setBusy(kind);
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(undefined);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const credits = artists
      .map((artist) => ({
        name: artist.name.trim(),
        mbid: artist.link?.id ?? "",
      }))
      .filter((artist) => artist.name);
    const edited = {
      trackName: trackName.trim(),
      trackDiscriminant: trackDiscriminant?.trim() || "",
      releaseName: releaseName.trim() || undefined,
      releaseDiscriminant: releaseDiscriminant?.trim() || "",
      // An empty ID unlinks.
      recordingMbId: recording?.id ?? "",
      releaseMbId: release?.id ?? "",
    };
    const edit = {
      ...edited,
      // Sent only when changed, as an empty one removes it: `play` may
      // predate a discriminant added since, from another tab, say.
      trackDiscriminant: changed(
        edited.trackDiscriminant,
        play.trackDiscriminant,
      ),
      releaseDiscriminant: changed(
        edited.releaseDiscriminant,
        play.releaseDiscriminant,
      ),
      artists: credits,
    };
    const next: Play = {
      ...play,
      trackName: edited.trackName,
      trackDiscriminant: edited.trackDiscriminant || undefined,
      releaseName: edited.releaseName,
      releaseDiscriminant: edited.releaseDiscriminant || undefined,
      artists: credits.map((artist) => artist.name),
      artistMbIds: credits.some((artist) => artist.mbid)
        ? credits.map((artist) => artist.mbid && `mbid:${artist.mbid}`)
        : undefined,
      recordingMbId: recording && `mbid:${recording.id}`,
      releaseMbId: release && `mbid:${release.id}`,
    };
    void run("save", async () => {
      if (updateAll) {
        if (changesBetween(play, next).length === 0) {
          throw new Error("Change something first.");
        }
        const { count, match } = await findMatches();
        setMatches(count);
        if (count > 0) {
          setReview({ next, edit, count, match });
          setBusy(undefined);
          return;
        }
      }
      await call("fm.teal.site.updatePlay", { uri: play.uri, ...edit });
      onSaved?.();
      onDone(next);
    });
  }

  /** Linking a recording takes its title and credited artists too. */
  function pickRecording(entity: MbEntity) {
    setRecording({ id: entity.id, name: entity.name });
    setTrackName(entity.name);
    if (entity.artists && entity.artists.length > 0) {
      setArtists(
        entity.artists.map((artist) =>
          draft(artist.name, artist.id, artist.name),
        ),
      );
    }
  }

  function pickRelease(entity: MbEntity) {
    setRelease({ id: entity.id, name: entity.name });
    setReleaseName(entity.name);
  }

  const isrc = play.isrc;
  const recordingSuggestion: MbSuggestion | undefined = isrc
    ? {
        label: `Recordings with this listen's ISRC (${isrc})`,
        load: (signal) => recordingsByIsrc(isrc, signal),
      }
    : undefined;
  const recordingId = recording?.id;
  const releaseSuggestion: MbSuggestion | undefined = recordingId
    ? {
        label: "Releases with the linked recording",
        load: (signal) => releasesOf("recording", recordingId, signal),
      }
    : undefined;

  function remove() {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    void run("delete", async () => {
      await call("fm.teal.site.deletePlay", { uri: play.uri });
      onSaved?.();
      onDone(null);
    });
  }

  const setArtist = (index: number, change: Partial<ArtistDraft>) =>
    setArtists((current) =>
      current.map((artist, i) =>
        i === index ? { ...artist, ...change } : artist,
      ),
    );
  const artistSeed = artists
    .map((artist) => artist.name.trim())
    .filter(Boolean)
    .join(" ");

  return (
    <dialog
      ref={dialog}
      onClose={() => (finished.current ? onDone(finished.current) : onClose())}
      aria-labelledby="play-editor-title"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-neutral-400/20 bg-white p-0 text-left text-neutral-800 shadow-2xl backdrop:bg-gray-950/50 backdrop:backdrop-blur-sm dark:bg-gray-900 dark:text-white"
    >
      {review && (
        <MatchingEditor
          play={play}
          {...review}
          onUpdated={(uris) => onOthers?.(uris, review.next)}
          onSaved={onSaved}
          onBack={() => setReview(undefined)}
          onFinished={() => {
            // Closed while the last request was out.
            if (!dialog.current) onDone(review.next);
            finished.current = review.next;
          }}
          onClose={() => dialog.current?.close()}
        />
      )}
      <form
        hidden={!!review}
        onSubmit={save}
        className={review ? undefined : "flex flex-col gap-4 p-5 sm:p-6"}
      >
        <div className="flex items-start justify-between gap-4">
          <h2
            id={review ? undefined : "play-editor-title"}
            className="text-lg font-semibold"
          >
            Edit listen
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
            className="-m-1 rounded-full p-1 text-neutral-500 hover:bg-neutral-500/10"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>

        <div>
          <div className="grid h-6 grid-cols-2 grid-rows-1 items-end gap-1">
            <label htmlFor="play-track" className={label}>
              Track
            </label>
            {showTrackDiscriminant && (
              <label
                htmlFor="play-track-discriminant"
                className={`${label} flex items-center gap-1`}
              >
                Subtitle
                <button
                  type="button"
                  aria-label="Remove track discriminant"
                  onClick={() => {
                    setTrackDiscriminant(undefined);
                    setShowTrackDiscriminant(false);
                  }}
                  className="flex size-4 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-500/10"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </label>
            )}
          </div>
          <div className="flex gap-1">
            <input
              id="play-track"
              required
              maxLength={256}
              value={trackName}
              onChange={(event) => setTrackName(event.target.value)}
              className={field}
            />
            {showTrackDiscriminant ? (
              <input
                id="play-track-discriminant"
                maxLength={128}
                value={trackDiscriminant}
                onChange={(event) => setTrackDiscriminant(event.target.value)}
                className={field}
              />
            ) : (
              <button
                type="button"
                aria-label="Add track discriminant"
                onClick={() => setShowTrackDiscriminant(true)}
                className="rounded-lg px-2 text-neutral-500 hover:bg-neutral-500/10"
              >
                <Ellipsis aria-hidden className="size-5" />
              </button>
            )}
          </div>
          <MusicBrainzField
            kind="recording"
            label="the track"
            linked={recording}
            seed={[trackName.trim(), trackDiscriminant?.trim(), artistSeed]
              .filter(Boolean)
              .join(" ")}
            suggestion={recordingSuggestion}
            onPick={pickRecording}
            onUnlink={() => setRecording(undefined)}
          />
        </div>

        <fieldset>
          <legend className={label}>Artists</legend>
          <div className="flex flex-col gap-2">
            {artists.map((artist, index) => (
              <div key={`${artist.key}${index}`}>
                <div className="flex gap-2">
                  <input
                    aria-label={`Artist ${index + 1}`}
                    maxLength={256}
                    value={artist.name}
                    onChange={(event) =>
                      setArtist(index, { name: event.target.value })
                    }
                    className={field}
                  />
                  {artists.length > 1 && (
                    <>
                      {index > 0 ? (
                        <button
                          type="button"
                          aria-label={`Move artist ${index + 1} up`}
                          onClick={() =>
                            setArtists((prev) => {
                              const arr = [...prev];
                              [arr[index - 1], arr[index]] = [
                                arr[index],
                                arr[index - 1],
                              ];
                              return arr;
                            })
                          }
                          className="shrink-0 rounded-lg px-2 text-neutral-500 hover:bg-neutral-500/10"
                        >
                          <ArrowUp aria-hidden className="size-4" />
                        </button>
                      ) : (
                        artists.length > 2 && <div className="w-11" />
                      )}
                      {index < artists.length - 1 ? (
                        <button
                          type="button"
                          aria-label={`Move artist ${index + 1} down`}
                          onClick={() =>
                            setArtists((prev) => {
                              const arr = [...prev];
                              [arr[index + 1], arr[index]] = [
                                arr[index],
                                arr[index + 1],
                              ];
                              return arr;
                            })
                          }
                          className="shrink-0 rounded-lg px-2 text-neutral-500 hover:bg-neutral-500/10"
                        >
                          <ArrowDown aria-hidden className="size-4" />
                        </button>
                      ) : (
                        artists.length > 2 && <div className="w-11" />
                      )}
                      <button
                        type="button"
                        aria-label={`Remove artist ${index + 1}`}
                        onClick={() =>
                          setArtists(artists.filter((_, i) => i !== index))
                        }
                        className="shrink-0 rounded-lg px-2 text-neutral-500 hover:bg-neutral-500/10"
                      >
                        <X aria-hidden className="size-4" />
                      </button>
                    </>
                  )}
                </div>
                <MusicBrainzField
                  kind="artist"
                  label={`artist ${index + 1}`}
                  linked={artist.link}
                  seed={artist.name.trim()}
                  onPick={(entity) =>
                    setArtist(index, {
                      name: entity.name,
                      link: { id: entity.id, name: entity.name },
                    })
                  }
                  onUnlink={() => setArtist(index, { link: undefined })}
                />
              </div>
            ))}
          </div>
          {artists.length < 32 && (
            <button
              type="button"
              onClick={() => setArtists([...artists, draft("")])}
              className="mt-2 flex items-center gap-1 text-sm text-teal-700 hover:underline dark:text-teal-300"
            >
              <Plus aria-hidden className="size-4" /> Add artist
            </button>
          )}
        </fieldset>

        <div>
          <div className="grid h-6 grid-cols-2 grid-rows-1 items-end gap-1">
            <label htmlFor="play-release" className={label}>
              Album
            </label>
            {showReleaseDiscriminant && (
              <label
                htmlFor="play-release-discriminant"
                className={`${label} flex items-center gap-1`}
              >
                Subtitle
                <button
                  type="button"
                  aria-label="Remove release discriminant"
                  onClick={() => {
                    setReleaseDiscriminant(undefined);
                    setShowReleaseDiscriminant(false);
                  }}
                  className="flex size-4 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-500/10"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </label>
            )}
          </div>
          <div className="flex gap-1">
            <input
              id="play-release"
              maxLength={256}
              value={releaseName}
              onChange={(event) => setReleaseName(event.target.value)}
              className={field}
            />
            {showReleaseDiscriminant ? (
              <input
                id="play-release-discriminant"
                maxLength={128}
                value={releaseDiscriminant}
                onChange={(event) => setReleaseDiscriminant(event.target.value)}
                className={field}
              />
            ) : (
              <button
                type="button"
                aria-label="Add release discriminant"
                onClick={() => setShowReleaseDiscriminant(true)}
                className="shrink-0 rounded-lg px-2 text-neutral-500 hover:bg-neutral-500/10"
              >
                <Ellipsis aria-hidden className="size-5" />
              </button>
            )}
          </div>
          <MusicBrainzField
            kind="release"
            label="the album"
            linked={release}
            seed={[releaseName.trim(), releaseDiscriminant?.trim(), artistSeed]
              .filter(Boolean)
              .join(" ")}
            suggestion={releaseSuggestion}
            onPick={pickRelease}
            onUnlink={() => setRelease(undefined)}
          />
        </div>

        {typeof matches === "string" && (
          <p className="text-xs text-neutral-500 dark:text-teal-100/50">
            Couldn't check for other listens with the same details. {matches}
          </p>
        )}
        {typeof matches === "number" && matches > 0 && (
          <div className="rounded-lg border border-neutral-400/30 p-3">
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={updateAll}
                onChange={(event) => {
                  setUpdateAll(event.target.checked);
                  setError(undefined);
                }}
                aria-describedby="play-matches"
                className="mt-0.5 size-4 shrink-0 accent-teal-600"
              />
              Also update {matches.toLocaleString("en")} other{" "}
              {matches === 1 ? "listen" : "listens"} with the same details
            </label>
            <p
              id="play-matches"
              className="mt-1 pl-6 text-xs text-neutral-500 dark:text-teal-100/50"
            >
              Your listens where the track, artists, album, subtitles,
              MusicBrainz links and ISRC are all exactly what they were here
              before this edit. Only what you change is updated.
            </p>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        )}

        <div className="mt-1 flex flex-wrap-reverse items-center justify-between gap-3">
          <button
            type="button"
            onClick={remove}
            disabled={busy !== undefined}
            className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-medium transition disabled:opacity-60 ${confirming ? "bg-red-600 text-white hover:bg-red-700" : "text-red-700 hover:bg-red-500/10 dark:text-red-300"}`}
          >
            <Trash2 aria-hidden className="size-4" />
            {busy === "delete"
              ? "Deleting…"
              : confirming
                ? "Delete for good"
                : "Delete listen"}
          </button>
          <button
            type="submit"
            disabled={busy !== undefined}
            className="rounded-full bg-teal-600 px-5 py-2 text-sm font-medium text-white transition hover:bg-teal-700 disabled:opacity-60"
          >
            {updateAll && typeof matches === "number"
              ? busy === "save"
                ? "Checking…"
                : `Review ${(matches + 1).toLocaleString("en")} listens`
              : busy === "save"
                ? "Saving…"
                : "Save"}
          </button>
        </div>

        {play.playedTime && (
          <div className="text-xs text-neutral-500 dark:text-teal-100/50">
            {formatDateTime(play.playedTime)}
          </div>
        )}
      </form>
    </dialog>
  );
}
