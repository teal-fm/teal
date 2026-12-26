import {
  Suspense,
  use,
  useDeferredValue,
  useState,
  type ReactNode,
} from "react";

import { getMoreMusicStats, type MusicPageData } from "~/lib/api";
import { useAuth } from "~/lib/auth";
import type { Preset } from "~/lib/dateRange";
import { plural } from "~/lib/format";
import { PERIOD_LABELS, type Period, type Profiles } from "~/lib/types";
import { Card, Empty } from "./Card";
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

/** The stats and who their listeners are, or null if they couldn't be loaded. */
type Answer = Pick<MusicPageData, "stats" | "profiles"> | null;

/** An artist page, whose answer may still be loading. */
export interface ArtistPageData extends Pick<MusicPageData, "music" | "plays"> {
  period: Period;
  answer: Answer | Promise<Answer>;
}

/** An artist, track or album: who listens to it most, and who just did. */
export function MusicPage({
  data,
  title,
  children,
}: {
  data: MusicPageData | ArtistPageData;
  title: string;
  /** Under the title, such as who a track is by. */
  children?: ReactNode;
}) {
  const { auth } = useAuth();
  const currentUserDid = auth.status === "signed-in" ? auth.did : undefined;
  const [moreProfiles, setProfiles] = useState<Profiles>({});
  const { music, plays } = data;
  const { period, answer } =
    "answer" in data ? data : { period: data.stats.period, answer: data };
  const later = { answer, id: JSON.stringify([music, period]) };
  const isTrack = music.track !== undefined;
  const isArtist = !isTrack && music.release === undefined;
  const library = currentUserDid && {
    handle: currentUserDid,
    // An album may be credited to someone other than the track artist.
    music: {
      ...music,
      artist: ("stats" in data && data.stats.artist) || music.artist,
    },
    search: { range: LIBRARY_RANGES[period] },
  };

  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-center gap-4 sm:gap-6">
          <WithAnswer {...later}>
            {(answer) => (
              <Cover
                key={answer?.stats.releaseMbId}
                releaseMbId={answer?.stats.releaseMbId}
                size={112}
              />
            )}
          </WithAnswer>
          <div className="min-w-0">
            <h1 className="font-display break-words text-3xl font-medium sm:text-4xl">
              <WithAnswer {...later}>
                {(answer) => (isArtist && answer?.stats.artist) || title}
              </WithAnswer>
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
            <WithAnswer {...later}>
              {(answer) =>
                answer
                  ? `${plural(answer.stats.plays, "listen")} from ${plural(answer.stats.listenerCount, "person", "people")} ${period === "all" ? "so far" : PERIOD_LABELS[period].toLowerCase()}`
                  : answer === undefined && (
                      <a href="#recent-listens" className="underline">
                        Counting… See recent listens
                      </a>
                    )
              }
            </WithAnswer>
          </p>
          <PeriodTabs value={period} periods={MUSIC_PERIODS} />
        </div>

        <div
          className={`grid items-start gap-4 md:grid-cols-2 ${isArtist ? "lg:grid-cols-3" : ""}`}
        >
          <Card title="Top listeners">
            <LaterRanking
              {...later}
              items={(stats) => stats.listeners}
              height={450}
              getMore={(offset) =>
                getMoreMusicStats({ data: { music, period, offset } }).then(
                  (page) => {
                    setProfiles((prev) => ({ ...prev, ...page.profiles }));
                    return page.stats.listeners;
                  },
                )
              }
              render={(listeners, profiles) => (
                <ListenerRanking
                  listeners={listeners}
                  profiles={{ ...profiles, ...moreProfiles }}
                />
              )}
            />
          </Card>
          {!isTrack && (
            <Card title="Top tracks">
              <LaterRanking
                {...later}
                items={(stats) => stats.tracks}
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
              <LaterRanking
                {...later}
                items={(stats) => stats.releases}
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
            id="recent-listens"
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

interface Later {
  answer: ArtistPageData["answer"];
  /** Another page or period starts over with placeholders. */
  id: string;
  /** Called with undefined while the answer is loading. */
  children: (answer?: Answer) => ReactNode;
}

function WithAnswer({ id, ...later }: Later) {
  return (
    <Suspense key={id} fallback={later.children()}>
      <Answered {...later} />
    </Suspense>
  );
}

function Answered({ answer, children }: Omit<Later, "id">) {
  // Keeps the old answer up while the same page's is read again.
  const shown = useDeferredValue(answer);

  return children(shown instanceof Promise ? use(shown) : shown);
}

function LaterRanking<T>({
  items,
  height = 530,
  getMore,
  render,
  ...later
}: Omit<Later, "children"> & {
  items: (stats: MusicPageData["stats"]) => T[];
  /** What ten rows and "Load more" take up, so little moves when they arrive. */
  height?: number;
  getMore: (offset: number) => Promise<T[]>;
  render: (items: T[], profiles: Profiles) => ReactNode;
}) {
  return (
    <WithAnswer {...later}>
      {(answer) =>
        answer ? (
          <MoreRanking
            initialItems={items(answer.stats)}
            getMore={getMore}
            render={(items) => render(items, answer.profiles)}
          />
        ) : answer === undefined ? (
          <div
            style={{ height }}
            className="animate-pulse rounded-md bg-black/5 motion-reduce:animate-none dark:bg-white/5"
          />
        ) : (
          <Empty>
            Couldn't load these. {/* Reloads the page. */}
            <a href="" className="underline">
              Try again
            </a>
          </Empty>
        )
      }
    </WithAnswer>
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
