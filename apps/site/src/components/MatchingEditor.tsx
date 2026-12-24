import { useEffect, useRef, useState } from "react";

import { useAuth } from "~/lib/auth";
import {
  changesBetween,
  tally,
  updateMatching,
  type MatchingBatch,
  type Outcomes,
} from "~/lib/matching";
import type { Play } from "~/lib/types";

const listens = (n: number) =>
  `${n.toLocaleString("en")} ${n === 1 ? "listen" : "listens"}`;
const were = (n: number) => (n === 1 ? "was" : "were");

const secondary =
  "rounded-full px-4 py-2 text-sm font-medium transition hover:bg-neutral-500/10 disabled:opacity-60";
const primary =
  "rounded-full bg-teal-600 px-5 py-2 text-sm font-medium text-white transition hover:bg-teal-700 disabled:opacity-60";

/** What's left to say about the listens that weren't updated. */
function leftovers(
  { skipped, failed }: ReturnType<typeof tally>,
  stopped: Awaited<ReturnType<typeof updateMatching>>,
) {
  return [
    skipped > 0 &&
      `${listens(skipped)} had changed or been deleted in the meantime, so ${skipped === 1 ? "it was" : "they were"} left alone.`,
    failed > 0 && `${listens(failed)} couldn't be updated.`,
    stopped === "RateLimited" &&
      "Your account's server only allows so many changes at a time. Wait an hour or so, then carry on.",
    stopped === "Unavailable" &&
      "Your account's server stopped accepting changes. Try again in a minute.",
    stopped === "Cancelled" && "You stopped the update.",
  ].filter(Boolean);
}

/**
 * Confirms an edit to `play` and to `count` other listens with the same
 * details, then makes it. `play` itself is saved last: until
 * then it still has the old details, so whatever is left can be found again.
 */
export function MatchingEditor({
  play,
  next,
  edit,
  count,
  match,
  onUpdated,
  onSaved,
  onBack,
  onFinished,
  onClose,
}: {
  play: Play;
  /** `play` as edited. */
  next: Play;
  /** The input that makes the edit, as updatePlay takes it. */
  edit: object;
  count: number;
  /** The details to match, as the count returned them. */
  match: string;
  /** Called with the URIs of the other listens as they're updated. */
  onUpdated: (uris: string[]) => void;
  onBack: () => void;
  /** Called once each run ends, however it does, if it may have saved anything. */
  onSaved?: () => void;
  /** Called once every listen is dealt with, this one included. */
  onFinished: () => void;
  onClose: () => void;
}) {
  const { call } = useAuth();
  const [state, setState] = useState<
    "confirm" | "running" | "stopping" | "partial" | "finished"
  >("confirm");
  const outcomes = useRef<Outcomes>(new Map());
  const [totals, setTotals] = useState(tally(outcomes.current));
  const [stopped, setStopped] =
    useState<Awaited<ReturnType<typeof updateMatching>>>();
  const { updated } = totals;
  /** The listen being edited no longer has its old details, so nothing can carry on. */
  const [sourceChanged, setSourceChanged] = useState(false);
  const [error, setError] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const running = useRef<AbortController | undefined>(undefined);
  const busy = state === "running" || state === "stopping";

  useEffect(() => heading.current?.focus(), [state === "confirm", busy]);
  // Leaving the page or closing the dialog stops after the current batch.
  useEffect(() => () => running.current?.abort(), []);

  async function start() {
    const controller = new AbortController();
    running.current = controller;
    setState("running");
    setStopped(undefined);
    setError(undefined);
    let saved = false;
    const send = (extra: { cursor?: string; finish?: true }) =>
      call<MatchingBatch>("fm.teal.site.updateMatchingPlays", {
        uri: play.uri,
        match,
        edit,
        ...extra,
      });
    try {
      const stop = await updateMatching(
        (cursor) => send({ cursor }),
        controller.signal,
        outcomes.current,
        (batch) => {
          setTotals(tally(outcomes.current));
          onUpdated(batch.updated);
          saved ||= batch.updated.length > 0;
        },
      );
      const done = tally(outcomes.current);
      setTotals(done);
      setStopped(stop);
      if (stop || done.failed > 0) {
        setState("partial");
        return;
      }
      const last = await send({ finish: true });
      if (last.updated.length === 0) {
        setStopped(last.stopped);
        setSourceChanged(last.skipped.length > 0);
        setError(
          last.skipped.length > 0
            ? "The listen you're editing changed in the meantime. Reload the page to see it."
            : "The listen you're editing couldn't be updated.",
        );
        setState("partial");
        return;
      }
      saved = true;
      setState("finished");
      onFinished();
    } catch (cause) {
      // A request that failed on the way back may have saved some.
      saved = true;
      setError(cause instanceof Error ? cause.message : String(cause));
      setState("partial");
    } finally {
      if (saved) onSaved?.();
    }
  }

  const all = count + 1;
  const total = Math.max(count, updated);

  return (
    <div
      // Escape would close the dialog halfway through.
      onKeyDown={(event) => {
        if (busy && event.key === "Escape") event.preventDefault();
      }}
      className="flex flex-col gap-4 p-5 sm:p-6"
    >
      <h2
        ref={heading}
        id="play-editor-title"
        tabIndex={-1}
        className="text-lg font-semibold outline-none"
      >
        {state === "confirm"
          ? `Update ${listens(all)}?`
          : busy
            ? "Updating listens…"
            : state === "finished"
              ? `Updated ${listens(updated + 1)}`
              : "Not everything was updated"}
      </h2>

      {state === "confirm" && (
        <>
          <p className="text-sm">
            This changes the listen you're editing and {listens(count)} of yours
            with exactly the same track, artists, album, subtitles, MusicBrainz
            links and ISRC. When you played them and everything else about them
            stays as it is.
          </p>
          <dl className="divide-y divide-neutral-400/15 rounded-lg border border-neutral-400/30 px-3">
            {changesBetween(play, next).map((change) => (
              <div key={change.label} className="py-2 text-sm">
                <dt className="text-xs text-neutral-500 dark:text-teal-100/50">
                  {change.label}
                </dt>
                <dd className="break-words">
                  <span className="text-neutral-500 dark:text-teal-100/50">
                    {change.before || "None"}
                  </span>{" "}
                  <span aria-hidden>→</span>
                  <span className="sr-only">becomes</span>{" "}
                  <span className="font-medium">{change.after || "None"}</span>
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-sm font-medium">There's no undo for this.</p>
        </>
      )}

      {busy && (
        <>
          <div
            role="progressbar"
            aria-label="Listens updated"
            aria-valuemax={total}
            aria-valuenow={updated}
            className="h-2 overflow-hidden rounded-full bg-neutral-500/20"
          >
            <div
              style={{ width: `${(updated / total) * 100}%` }}
              className="h-full bg-teal-600 transition-[width]"
            />
          </div>
          <p role="status" className="text-sm">
            {updated.toLocaleString("en")} of {total.toLocaleString("en")} other
            listens updated. Keep this page open.
          </p>
        </>
      )}

      {(state === "partial" || state === "finished") && (
        <div role="status" className="flex flex-col gap-2 text-sm">
          {state === "partial" && (
            <p>
              {updated.toLocaleString("en")} of {total.toLocaleString("en")}{" "}
              other listens {were(updated)} updated.
            </p>
          )}
          {leftovers(totals, stopped).map((line) => (
            <p key={String(line)}>{line}</p>
          ))}
          {error && (
            <p role="alert" className="text-red-700 dark:text-red-300">
              {error}
            </p>
          )}
          {state === "partial" && !sourceChanged && (
            <p>
              The listen you're editing still has its old details, so you can
              carry on now or edit it again later to update the rest.
            </p>
          )}
        </div>
      )}

      <div className="mt-1 flex flex-wrap justify-end gap-2">
        {state === "confirm" && (
          <>
            <button type="button" onClick={onBack} className={secondary}>
              Back
            </button>
            <button type="button" onClick={start} className={primary}>
              Update {listens(all)}
            </button>
          </>
        )}
        {busy && (
          <button
            type="button"
            disabled={state === "stopping"}
            onClick={() => {
              running.current?.abort();
              setState("stopping");
            }}
            className={secondary}
          >
            {state === "stopping" ? "Stopping…" : "Stop"}
          </button>
        )}
        {state === "partial" && (
          <>
            <button type="button" onClick={onClose} className={secondary}>
              Close
            </button>
            {!sourceChanged && (
              <button type="button" onClick={start} className={primary}>
                Carry on
              </button>
            )}
          </>
        )}
        {state === "finished" && (
          <button type="button" onClick={onClose} className={primary}>
            Done
          </button>
        )}
      </div>
    </div>
  );
}
