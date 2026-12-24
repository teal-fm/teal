import { createFileRoute, Link } from "@tanstack/react-router";
import { ChartNoAxesColumn } from "lucide-react";

import { Avatar } from "~/components/Avatar";
import { Card } from "~/components/Card";
import { Header } from "~/components/Header";
import { NowPlaying } from "~/components/NowPlaying";
import { PeriodTabs } from "~/components/PeriodTabs";
import { PlayList } from "~/components/PlayList";
import {
  ArtistRanking,
  MoreRanking,
  TrackRanking,
} from "~/components/Rankings";
import { TopListenerBadges } from "~/components/TopListenerBadges";
import { YearInMusicLink } from "~/components/YearInMusic";
import { getMoreActorStats, getProfilePage } from "~/lib/api";
import { displayName, listenedTo, profilePath } from "~/lib/format";
import { ActorStats, PERIOD_LABELS, periodOf, type Period } from "~/lib/types";

const PROFILE_PERIODS: Period[] = ["week", "month", "year", "all"];

type RankingKey = "artists" | "tracks" | "releases";

export const Route = createFileRoute("/profile/$handle")({
  validateSearch: (search: Record<string, unknown>): { period?: Period } => {
    const period = periodOf(search.period, "month");

    return period === "month" ? {} : { period };
  },
  loaderDeps: ({ search }) => ({ period: search.period ?? "month" }),
  loader: ({ params, deps }) =>
    getProfilePage({ data: { actor: params.handle, period: deps.period } }),
  head: ({ loaderData }) => {
    const name = loaderData
      ? displayName(loaderData.profile, loaderData.profile.did)
      : "Listener";

    return { meta: [{ title: `${name} · teal.fm` }] };
  },
  component: ProfilePage,
});

function ProfilePage() {
  const { profile, stats, plays, nowPlaying, topListener } =
    Route.useLoaderData();
  const { period } = Route.useLoaderDeps();
  const name = displayName(profile, profile.did);
  function createGetMore<TKey extends RankingKey>(key: TKey) {
    return async (offset: number) =>
      await getMoreActorStats({
        data: { did: profile.did, period, offset },
      }).then((page) => page[key]);
  }

  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <div
          className={`flex items-center gap-4 sm:gap-6 ${topListener?.count ? "mb-4" : "mb-8"}`}
        >
          <Avatar profile={profile} size={88} />
          <div className="min-w-0">
            <h1 className="font-display truncate text-3xl font-medium sm:text-4xl">
              {name}
            </h1>
            {profile.handle && (
              <a
                href={`https://bsky.app/profile/${profile.did}`}
                className="text-neutral-600 hover:underline dark:text-teal-100/60"
              >
                @{profile.handle}
              </a>
            )}
            <p className="mt-1 text-sm text-neutral-600 dark:text-teal-100/60">
              {listenedTo(
                stats.totalPlays,
                stats.totalArtists,
                stats.totalReleases,
                stats.totalTracks,
              )}{" "}
              all time
            </p>
            <NowPlaying
              key={profile.did}
              did={profile.did}
              initial={nowPlaying}
            />
            <div>
              <Link
                to="/profile/$handle/library"
                params={{ handle: profilePath(profile, profile.did) }}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-500/10 py-1 pl-2.5 pr-3 text-sm font-medium text-teal-800 transition-colors hover:bg-teal-500/20 dark:text-teal-200"
              >
                <ChartNoAxesColumn aria-hidden className="size-3.5 shrink-0" />
                Library by date
              </Link>
            </div>
            <YearInMusicLink did={profile.did} handle={profile.handle} />
          </div>
        </div>

        {topListener && (
          <TopListenerBadges
            key={profile.did}
            did={profile.did}
            initial={topListener}
          />
        )}

        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <p className="text-neutral-600 dark:text-teal-100/60">
            {period !== "all" &&
              `${listenedTo(
                stats.plays,
                stats.artistCount,
                stats.releaseCount,
                stats.trackCount,
              )} ${PERIOD_LABELS[period].toLowerCase()}`}
          </p>
          <PeriodTabs value={period} periods={PROFILE_PERIODS} />
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Card title="Top artists">
            <MoreRanking
              initialItems={stats.artists}
              getMore={createGetMore("artists")}
              render={(artists) => <ArtistRanking artists={artists} />}
            />
          </Card>
          <Card title="Top tracks">
            <MoreRanking<ActorStats["tracks"][number]>
              initialItems={stats.tracks}
              getMore={createGetMore("tracks")}
              render={(tracks) => <TrackRanking tracks={tracks} />}
            />
          </Card>
          <Card title="Top albums">
            <MoreRanking
              initialItems={stats.releases}
              getMore={createGetMore("releases")}
              render={(releases) => <TrackRanking tracks={releases} />}
            />
          </Card>
        </div>

        <div className="mt-4">
          <Card
            title="Listens"
            action={
              <Link
                to="/profile/$handle/library"
                params={{ handle: profilePath(profile, profile.did) }}
                className="text-sm font-medium text-teal-700 hover:underline dark:text-teal-300"
              >
                Browse by date
              </Link>
            }
          >
            <PlayList initial={plays} filter={{ did: profile.did }} />
          </Card>
        </div>
      </main>
    </>
  );
}
