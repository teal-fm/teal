import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, LoaderCircle, ScanSearch } from "lucide-react";

import { SignInForm } from "~/components/Account";
import { Avatar } from "~/components/Avatar";
import { Card, Empty } from "~/components/Card";
import { Cover } from "~/components/Cover";
import { Header } from "~/components/Header";
import { useAuth } from "~/lib/auth";
import { scanDuplicates, type ScanPage } from "~/lib/duplicates";
import { plural, profilePath } from "~/lib/format";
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
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);

  async function start() {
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
      {scan.status === "done" && scan.result.extras > 0 && (
        <Matches groups={scan.result.groups} />
      )}
    </>
  );
}

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});

function Matches({ groups }: { groups: Play[][] }) {
  const [limit, setLimit] = useState(20);
  return (
    <div className="mt-8">
      <Card title={plural(groups.length, "matching group")}>
        <p className="text-sm text-neutral-600 dark:text-teal-100/60">
          Each group counts as one listen plus any possible duplicates. Review
          opens the listen in a new tab.
        </p>
        <ul className="divide-y divide-neutral-400/20">
          {groups.slice(0, limit).map((plays) => (
            <Match key={plays[0].uri} plays={plays} />
          ))}
        </ul>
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

function Match({ plays }: { plays: Play[] }) {
  const [limit, setLimit] = useState(5);
  const first = plays[0];
  return (
    <li className="py-4 last:pb-0">
      <div className="flex items-center gap-3">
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
        {plays.slice(0, limit).map((play) => {
          const { rkey } = parseAtUri(play.uri);
          return (
            <li key={play.uri}>
              <Link
                to="/listen/$actor/$rkey"
                params={{ actor: play.did, rkey }}
                target="_blank"
                rel="noopener"
                className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-teal-500/10"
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
      {plays.length > limit && (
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
