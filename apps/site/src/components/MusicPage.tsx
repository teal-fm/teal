import { useState, type ReactNode } from "react";

import { getMoreMusicStats, type MusicPageData } from "~/lib/api";
import { useAuth } from "~/lib/auth";
import type { Preset } from "~/lib/dateRange";
import { plural } from "~/lib/format";
import { PERIOD_LABELS, type Period } from "~/lib/types";
import { Card } from "./Card";
import { Cover } from "./Cover";
import { Header } from "./Header";
import { LibraryLink } from "./MusicLinks";
import { PeriodTabs } from "./PeriodTabs";
import { PlayList } from "./PlayList";
import { ListenerRanking, MoreRanking, TrackRanking } from "./Rankings";

/** The library's range closest to each period. */
const LIBRARY_RANGES: Record<Period, Preset | undefined> = {
  day: "7d",
  week: "7d",
  month: undefined,
  year: "365d",
  all: "all",
};

const MUSIC_PERIODS: Period[] = ["week", "month", "year", "all"];

/** An artist, track or album: who listens to it most, and who just did. */
export function MusicPage({
  data: { music, stats, plays, profiles: _profiles },
  title,
  children,
}: {
  data: MusicPageData;
  title: string;
  /** Under the title, such as who a track is by. */
  children?: ReactNode;
}) {
  const { auth } = useAuth();
  const currentUserDid = auth.status === "signed-in" ? auth.did : undefined;
  const [profiles, setProfiles] = useState(_profiles);
  const { period } = stats;
  const isTrack = music.track !== undefined;
  const isArtist = !isTrack && music.release === undefined;
  const library = currentUserDid && {
    handle: currentUserDid,
    // An album may be credited to someone other than the track artist.
    music: { ...music, artist: stats.artist ?? music.artist },
    search: { range: LIBRARY_RANGES[period] },
  };

  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-center gap-4 sm:gap-6">
          <Cover
            key={stats.releaseMbId}
            releaseMbId={stats.releaseMbId}
            size={112}
          />
          <div className="min-w-0">
            <h1 className="font-display break-words text-3xl font-medium sm:text-4xl">
              {title}
            </h1>
            {children}
            {library && (
              <p className="mt-2">
                <LibraryLink
                  {...library}
                  className="text-sm font-medium text-teal-700 hover:underline dark:text-teal-300"
                >
                  View in your library
                </LibraryLink>
              </p>
            )}
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <p className="text-neutral-600 dark:text-teal-100/60">
            {plural(stats.plays, "listen")} from{" "}
            {plural(stats.listenerCount, "person", "people")}{" "}
            {period === "all" ? "so far" : PERIOD_LABELS[period].toLowerCase()}
          </p>
          <PeriodTabs value={period} periods={MUSIC_PERIODS} />
        </div>

        <div
          className={`grid items-start gap-4 md:grid-cols-2 ${isArtist ? "lg:grid-cols-3" : ""}`}
        >
          <Card title="Top listeners">
            <MoreRanking
              initialItems={stats.listeners}
              getMore={(offset) =>
                getMoreMusicStats({ data: { music, period, offset } }).then(
                  (page) => {
                    setProfiles((prev) => ({ ...prev, ...page.profiles }));
                    return page.stats.listeners;
                  },
                )
              }
              render={(listeners) => (
                <ListenerRanking listeners={listeners} profiles={profiles} />
              )}
            />
          </Card>
          {!isTrack && (
            <Card title="Top tracks">
              <MoreRanking
                initialItems={stats.tracks}
                getMore={(offset) =>
                  getMoreMusicStats({
                    data: { music, period, offset },
                  }).then(({ stats }) => stats.tracks)
                }
                render={(tracks) => (
                  <TrackRanking tracks={tracks} hideArtist={isArtist} />
                )}
              />
            </Card>
          )}
          {isArtist && (
            <Card title="Top albums">
              <MoreRanking
                initialItems={stats.releases}
                getMore={(offset) =>
                  getMoreMusicStats({
                    data: { music, period, offset },
                  }).then(({ stats }) => stats.releases)
                }
                render={(releases) => (
                  <TrackRanking tracks={releases} hideArtist />
                )}
              />
            </Card>
          )}
          <div
            className={
              isTrack
                ? "min-w-0 lg:col-span-2"
                : "min-w-0 md:col-span-2 lg:col-span-full"
            }
          >
            <Card
              title="Recent listens"
              action={
                library && (
                  <LibraryLink
                    {...library}
                    className="rounded-full bg-black/5 px-4 py-2 text-sm transition-colors hover:bg-black/10 dark:bg-white/5 dark:hover:bg-white/10"
                  >
                    Me
                  </LibraryLink>
                )
              }
            >
              <PlayList initial={plays} filter={music} showPeople />
            </Card>
          </div>
        </div>
      </main>
    </>
  );
}

/** Shared by the three routes: ?period=, all time unless it says otherwise. */
export function musicSearch(search: Record<string, unknown>): {
  period?: Period;
} {
  const period = MUSIC_PERIODS.find((known) => known === search.period);

  return {
    period: period && period !== "all" ? period : undefined,
  };
}
