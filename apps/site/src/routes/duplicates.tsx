import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, LoaderCircle, ScanSearch } from "lucide-react";

import { SignInForm } from "~/components/Account";
import { Avatar } from "~/components/Avatar";
import { Card, Empty } from "~/components/Card";
import { CleanupDialog } from "~/components/CleanupDialog";
import { Cover } from "~/components/Cover";
import { Header } from "~/components/Header";
import { useAuth } from "~/lib/auth";
import { scanDuplicates, type ScanPage } from "~/lib/duplicates";
import { plural, profilePath } from "~/lib/format";
import { planGroup, suggestedKeeper } from "~/lib/mergePlays";
import { parseAtUri } from "~/lib/records";
import type { Play, Profile } from "~/lib/types";

export const Route = createFileRoute("/duplicates")({
  head: () => ({ meta: [{ title: "Find duplicate listens · teal.fm" }] }),
  component: DuplicatesPage,
});

function DuplicatesPage() {
  const { auth } = useAuth();
  return (
    <>
      <Header signInBelow={auth.status === "signed-out"} />
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="font-display text-4xl font-medium">
          Find duplicate listens
        </h1>
        <p className="mb-6 mt-2 text-neutral-600 dark:text-teal-100/60">
          Check for the same track logged more than once within five seconds.
          Scanning won’t change or delete any listens.
        </p>
        {auth.status === "signed-in" ? (
          <Scanner key={auth.did} did={auth.did} profile={auth.profile} />
        ) : auth.status === "signed-out" ? (
          <Card title="Sign in to scan your profile">
            <SignInForm className="max-w-sm">
              You can check the listens Teal has indexed for your account.
            </SignInForm>
          </Card>
        ) : (
          <Empty>
            {auth.status === "loading"
              ? "Checking your sign-in…"
              : "Signing in isn’t available right now."}
          </Empty>
        )}
      </main>
    </>
  );
}

type Result = Awaited<ReturnType<typeof scanDuplicates>>;
type Scan =
  | { status: "idle" | "cancelled" | "failed" }
  | { status: "running"; scanned: number }
  | { status: "done"; result: Result };

function Scanner({ did, profile }: { did: string; profile?: Profile }) {
  const { call } = useAuth();
  const [scan, setScan] = useState<Scan>({ status: "idle" });
  const [notice, setNotice] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);

  async function start() {
    setNotice("");
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setScan({ status: "running", scanned: 0 });
    try {
      const result = await scanDuplicates(
        did,
        (cursor) =>
          call<ScanPage>("fm.teal.site.scanPlays", { cursor }, signal),
        (scanned) => setScan({ status: "running", scanned }),
        signal,
      );
      if (!signal.aborted) setScan({ status: "done", result });
    } catch {
      if (!signal.aborted) setScan({ status: "failed" });
    }
  }

  const running = scan.status === "running";
  return (
    <>
      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-neutral-400/20 bg-gray-100/50 p-4 dark:bg-gray-900/50 sm:p-5">
        <Avatar profile={profile} size={44} />
        <div className="min-w-0 flex-1 basis-40">
          <Link
            to="/profile/$handle"
            params={{ handle: profilePath(profile, did) }}
            className="block truncate font-semibold hover:underline"
          >
            {profile?.handle ? `@${profile.handle}` : did}
          </Link>
          <p
            role="status"
            className="text-sm text-neutral-600 dark:text-teal-100/60"
          >
            {scan.status === "idle" && "All listens indexed by Teal"}
            {scan.status === "running" &&
              `Scanning… ${plural(scan.scanned, "listen")} checked`}
            {scan.status === "cancelled" && "Scan cancelled."}
            {scan.status === "failed" &&
              "Couldn’t finish the scan. Please try again."}
            {scan.status === "done" &&
              (!scan.result.scanned
                ? "No indexed listens yet."
                : `${plural(scan.result.scanned, "listen")} checked · ${scan.result.extras ? plural(scan.result.extras, "possible duplicate") : "No duplicates found"}`)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (running) {
              current.current?.abort();
              setScan({ status: "cancelled" });
            } else void start();
          }}
          className="inline-flex items-center gap-2 rounded-full bg-teal-700 px-4 py-2 text-sm font-medium text-white transition hover:bg-teal-800"
        >
          {running ? (
            <LoaderCircle
              aria-hidden
              className="size-4 motion-safe:animate-spin"
            />
          ) : (
            <ScanSearch aria-hidden className="size-4" />
          )}
          {running
            ? "Cancel"
            : scan.status === "done"
              ? "Scan again"
              : "Scan my profile"}
        </button>
      </section>
      <p className="mt-3 text-sm text-neutral-600 dark:text-teal-100/60">
        We match MusicBrainz recording IDs. If either ID is missing, the title,
        version and artist names must match. We skip listens without a playback
        time or enough track details.
      </p>
      {notice && (
        <p
          role="status"
          className="mt-4 rounded-xl bg-teal-500/10 p-4 text-sm font-medium"
        >
          {notice}
        </p>
      )}
      {scan.status === "done" && scan.result.extras > 0 && (
        <Matches
          groups={scan.result.groups}
          account={profile?.handle ?? did}
          onFinish={(message, remaining) => {
            setNotice(message);
            if (remaining) {
              const extras = remaining.reduce(
                (n, group) => n + group.length - 1,
                0,
              );
              setScan({
                status: "done",
                result: {
                  groups: remaining,
                  extras,
                  scanned: scan.result.scanned - (scan.result.extras - extras),
                },
              });
            } else setScan({ status: "idle" });
            window.scrollTo(0, 0);
          }}
        />
      )}
    </>
  );
}

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});

function Matches({
  groups,
  account,
  onFinish,
}: {
  groups: Play[][];
  account: string;
  onFinish: (message: string, remaining?: Play[][]) => void;
}) {
  const [limit, setLimit] = useState(20);
  const [keepers, setKeepers] = useState(() => new Map<string, Play>());
  const [review, setReview] = useState(false);
  const all = keepers.size === groups.length;
  const selected = groups.flatMap((plays) => {
    const keep = keepers.get(plays[0].uri);
    return keep ? [planGroup(plays, keep)] : [];
  });
  const total = selected.reduce((n, plan) => n + plan.remove.length, 0);
  return (
    <div className="mt-8">
      <Card title={plural(groups.length, "matching group")}>
        <p className="text-sm text-neutral-600 dark:text-teal-100/60">
          Select the groups to clean up. We suggest keeping the listen with the
          most details. You can pick a different one in each group.
        </p>
        <div className="sticky top-2 z-10 my-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-400/20 bg-white/95 p-3 text-sm shadow-sm backdrop-blur dark:bg-gray-900/95">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={all}
              ref={(element) => {
                if (element) element.indeterminate = !all && keepers.size > 0;
              }}
              onChange={() =>
                setKeepers(
                  all
                    ? new Map()
                    : new Map(
                        groups.map((plays) => [
                          plays[0].uri,
                          keepers.get(plays[0].uri) ?? suggestedKeeper(plays),
                        ]),
                      ),
                )
              }
              className="size-4 accent-teal-700"
            />
            {groups.length === 1
              ? "Select group"
              : `Select all ${groups.length} groups`}
          </label>
          <button
            type="button"
            disabled={!total}
            onClick={() => setReview(true)}
            className="rounded-full bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {total
              ? `Review ${plural(total, "duplicate")}`
              : "Review selection"}
          </button>
        </div>
        <ul className="divide-y divide-neutral-400/20">
          {groups.slice(0, limit).map((plays) => (
            <Match
              key={plays[0].uri}
              plays={plays}
              keep={keepers.get(plays[0].uri)}
              choose={(play) => {
                const next = new Map(keepers);
                if (play) next.set(plays[0].uri, play);
                else next.delete(plays[0].uri);
                setKeepers(next);
              }}
            />
          ))}
        </ul>
        {review && (
          <CleanupDialog
            plans={selected}
            account={account}
            onCancel={() => setReview(false)}
            onFinish={(message, complete) => {
              setReview(false);
              setKeepers(new Map());
              onFinish(
                message,
                complete
                  ? groups.filter((plays) => !keepers.has(plays[0].uri))
                  : undefined,
              );
            }}
          />
        )}
        {groups.length > limit && (
          <button
            type="button"
            onClick={() => setLimit(limit + 20)}
            className="mt-4 self-center rounded-full border border-neutral-400/30 px-4 py-2 text-sm font-medium hover:bg-teal-500/10"
          >
            Show more groups
          </button>
        )}
      </Card>
    </div>
  );
}

function Match({
  plays,
  keep,
  choose,
}: {
  plays: Play[];
  keep?: Play;
  choose: (play?: Play) => void;
}) {
  const [limit, setLimit] = useState(5);
  const first = plays[0];
  return (
    <li className="py-4 last:pb-0">
      <div className="flex items-center gap-3">
        <input
          type="checkbox"
          aria-label={`Select group for ${first.trackName} at ${first.playedTime}`}
          checked={!!keep}
          onChange={(e) =>
            choose(e.target.checked ? suggestedKeeper(plays) : undefined)
          }
          className="size-4 shrink-0 accent-teal-700"
        />
        <Cover releaseMbId={first.releaseMbId} />
        <div className="min-w-0 break-words">
          <p className="font-semibold">
            {first.trackName}
            {first.trackDiscriminant && ` (${first.trackDiscriminant})`}
          </p>
          <p className="text-sm">{first.artists.join(", ")}</p>
        </div>
        <span className="ml-auto shrink-0 text-sm text-teal-800 dark:text-teal-200">
          {plural(plays.length, "listen")}
        </span>
      </div>
      <ul className="mt-2 border-l-2 border-teal-500/30 pl-3 sm:ml-5">
        {plays.slice(0, keep ? plays.length : limit).map((play) => {
          const { rkey } = parseAtUri(play.uri);
          return (
            <li key={play.uri} className="flex items-center gap-1">
              {keep && (
                <label className="has-checked:text-teal-700 dark:has-checked:text-teal-300 flex shrink-0 items-center gap-1 py-2 text-xs font-medium">
                  <input
                    type="radio"
                    name={first.uri}
                    checked={keep.uri === play.uri}
                    onChange={() => choose(play)}
                    aria-label={`Keep ${play.trackName} · ${rkey}`}
                    className="size-4 accent-teal-700"
                  />
                  Keep
                </label>
              )}
              <Link
                to="/listen/$actor/$rkey"
                params={{ actor: play.did, rkey }}
                target="_blank"
                rel="noopener"
                className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-teal-500/10"
              >
                <div className="min-w-0 flex-1">
                  <time
                    dateTime={play.playedTime}
                    className="font-medium tabular-nums"
                  >
                    {dateTime.format(Date.parse(play.playedTime ?? ""))}
                  </time>
                  <p className="break-words text-xs text-neutral-600 dark:text-teal-100/60">
                    {[play.releaseName, play.musicService, play.client, rkey]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <span className="flex items-center gap-1 text-teal-700 dark:text-teal-300">
                  Review <ArrowUpRight aria-hidden className="size-4" />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {!keep && plays.length > limit && (
        <button
          type="button"
          onClick={() => setLimit(limit + 20)}
          className="ml-5 mt-2 text-sm font-medium text-teal-700 hover:underline dark:text-teal-300"
        >
          Show more listens
        </button>
      )}
    </li>
  );
}
