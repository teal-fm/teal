import { useEffect, useRef, useState } from "react";

import { useAuth } from "~/lib/auth";
import { plural } from "~/lib/format";
import { applyCleanup, type Cleanup, type MergeReply } from "~/lib/mergePlays";
import { parseAtUri } from "~/lib/records";
import type { Play } from "~/lib/types";

function summary(play: Play) {
  return [
    play.playedTime && new Date(play.playedTime).toLocaleString(),
    play.releaseName,
    play.musicService,
    play.client,
    parseAtUri(play.uri).rkey,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function CleanupDialog({
  plans,
  account,
  onCancel,
  onFinish,
}: {
  plans: Cleanup[];
  account: string;
  onCancel: () => void;
  onFinish: (message: string, complete: boolean) => void;
}) {
  const { call } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [merge, setMerge] = useState(false);
  const [removed, setRemoved] = useState<number>();
  const [stopping, setStopping] = useState(false);
  const busy = removed !== undefined;
  const total = plans.reduce((n, plan) => n + plan.remove.length, 0);
  const enrich = plans.filter((plan) => plan.fill.length).length;
  const twins = plans.reduce(
    (n, plan) => n + plan.remove.filter((p) => p.twinCid).length,
    0,
  );

  useEffect(() => {
    dialog.current?.showModal();
    return () => pending.current?.abort();
  }, []);

  async function confirm() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    let confirmed = 0;
    setRemoved(0);
    try {
      await applyCleanup(
        plans[0].keep.did,
        plans,
        merge,
        (batch) => call<MergeReply>("fm.teal.site.mergePlays", batch),
        (count) => {
          confirmed = count;
          setRemoved(count);
        },
        controller.signal,
      );
      onFinish(
        `Deleted ${plural(total, "duplicate")} and kept ${plural(plans.length, "listen")}.`,
        true,
      );
    } catch {
      const reason = controller.signal.aborted
        ? "Cleanup stopped."
        : "Couldn’t finish cleanup. Some listens may have changed.";
      onFinish(
        `${reason} Confirmed ${plural(confirmed, "deletion")}. Scan again to check what remains.`,
        false,
      );
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="cleanup-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-neutral-400/20 bg-white p-5 text-left text-neutral-800 shadow-2xl backdrop:bg-gray-950/50 backdrop:backdrop-blur-sm dark:bg-gray-900 dark:text-white sm:p-6"
    >
      <h2 id="cleanup-title" className="font-display text-2xl font-medium">
        {busy ? "Cleaning up listens" : "Review duplicates"}
      </h2>
      {busy ? (
        <div className="mt-4">
          <progress
            className="w-full accent-teal-600"
            value={removed}
            max={total}
          />
          <p role="status" className="mt-2 text-sm">
            {stopping
              ? "Stopping after this batch…"
              : `${removed} of ${total} duplicates deleted. Keep this page open.`}
          </p>
          <button
            type="button"
            disabled={stopping}
            className="mt-4 rounded-full border border-neutral-400/30 px-4 py-2 text-sm disabled:opacity-50"
            onClick={() => {
              setStopping(true);
              pending.current?.abort();
            }}
          >
            Stop after this batch
          </button>
        </div>
      ) : (
        <>
          <p className="mt-2 break-words text-sm">
            Keep {plural(plans.length, "listen")} and permanently delete{" "}
            {plural(total, "duplicate")} from <strong>{account}</strong>.
            {twins > 0 &&
              ` This also deletes ${plural(twins, "legacy copy", "legacy copies")}.`}{" "}
            This can’t be undone.
          </p>
          {enrich > 0 && (
            <label className="mt-4 flex gap-3 rounded-xl bg-teal-500/10 p-3 text-sm">
              <input
                type="checkbox"
                checked={merge}
                onChange={(event) => setMerge(event.target.checked)}
                className="mt-1 size-4 shrink-0 accent-teal-700"
              />
              <span>
                <strong>
                  Merge missing details into {plural(enrich, "listen")}
                </strong>
                <br />
                Copy the details shown below before deleting. Existing values
                stay unchanged.
              </span>
            </label>
          )}
          <ul className="my-4 max-h-[35dvh] divide-y divide-neutral-400/20 overflow-y-auto border-y border-neutral-400/20 text-sm">
            {plans.map(({ keep, remove, fill }) => (
              <li key={keep.uri} className="space-y-1 break-words py-3">
                <p className="font-semibold">
                  {[keep.trackName, keep.artists.join(", ")]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="text-xs">
                  <strong className="text-teal-700 dark:text-teal-300">
                    Keep
                  </strong>{" "}
                  {summary(keep)}
                </p>
                {fill.map((detail) => (
                  <p key={detail.field} className="text-xs">
                    {merge ? "Add" : "Skip"} {detail.label} · {detail.value}
                  </p>
                ))}
                {remove.map((play) => (
                  <p key={play.uri} className="text-xs">
                    <strong className="text-red-700 dark:text-red-300">
                      Delete
                    </strong>{" "}
                    {summary(play)}
                  </p>
                ))}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-end gap-2 text-sm font-medium">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-full border border-neutral-400/30 px-4 py-2 hover:bg-neutral-500/10"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void confirm()}
              className="rounded-full bg-red-700 px-4 py-2 text-white hover:bg-red-800"
            >
              {merge ? "Merge and delete" : "Delete"}{" "}
              {plural(total, "duplicate")}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
