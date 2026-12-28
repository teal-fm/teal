import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { CopyCheck, Menu } from "lucide-react";

import {
  getActorHistory,
  getLibraryStats,
  getPlays,
  type PlaysFilter,
} from "~/lib/api";
import { useOwns } from "~/lib/auth";
import {
  dateRangeError,
  daysOfPreset,
  DEFAULT_PRESET,
  localTimeZone,
  playTimesOf,
} from "~/lib/dateRange";
import { count, displayName, profilePath } from "~/lib/format";
import {
  libraryTabs,
  rangeSearch,
  type LibrarySearch,
  type LibraryTab,
} from "~/lib/library";
import type { Music, MusicNames, Profile } from "~/lib/types";
import { Avatar } from "./Avatar";
import { Card, Empty } from "./Card";
import { Cover } from "./Cover";
import { DateRangePicker } from "./DateRangePicker";
import { dropdownItem, dropdownMenu, useDropdown } from "./Dropdown";
import { Header } from "./Header";
import { HistoryChart } from "./HistoryChart";
import { LibraryRanking } from "./LibraryRanking";
import { LibraryLink, LibraryLinks } from "./MusicLinks";
import { PlayList } from "./PlayList";

const TAB_LABELS: Record<LibraryTab, string> = {
  listens: "Listens",
  artists: "Artists",
  albums: "Albums",
  tracks: "Tracks",
};

/** The tabs with a ranking, by what ActorStats calls it and its count. */
const COUNTS = [
  { tab: "artists", ranking: "artists", kind: "artist" },
  { tab: "albums", ranking: "releases", kind: "release" },
  { tab: "tracks", ranking: "tracks", kind: "track" },
] as const;

/**
 * Loads something in the browser whenever `key` changes, and only once
 * `enabled`. What came back for another key is never returned. A new `version`
 * loads it again, showing what there is until then.
 */
function useLoaded<T>(
  key: string,
  load: () => Promise<T>,
  { enabled = true, version = 0 } = {},
) {
  const [state, setState] = useState<{
    key: string;
    version: number;
    data?: T;
  }>();
  const known = state?.key === key ? state : undefined;
  const settled = known?.version === version;

  useEffect(() => {
    if (!enabled || settled) return;
    let current = true;
    load().then(
      (data) => current && setState({ key, version, data }),
      () => current && setState({ key, version }),
    );

    return () => {
      current = false;
    };
  }, [key, version, enabled, settled]);

  return {
    data: known?.data,
    /** Which version `data` is. */
    version: known?.version,
    failed: settled && known.data === undefined,
    retry: () => setState(undefined),
  };
}

function Pending({
  what,
  failed,
  retry,
}: {
  what: string;
  failed: boolean;
  retry: () => void;
}) {
  if (!failed)
    return (
      <div role="status">
        <Empty>Loading {what}…</Empty>
      </div>
    );

  return (
    <div role="alert" className="pb-4 text-center">
      <Empty>Couldn't load {what} for this date range.</Empty>
      <button
        type="button"
        onClick={retry}
        className="rounded-full border border-teal-500/30 px-4 py-2 text-sm font-medium text-teal-700 transition hover:bg-teal-500/10 dark:text-teal-300"
      >
        Try again
      </button>
    </div>
  );
}

function Figure({ label, value }: { label: string; value?: ReactNode }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-sm text-neutral-600 dark:text-teal-100/60">
        {label}
      </dt>
      <dd className="text-2xl font-semibold">{value ?? "–"}</dd>
    </div>
  );
}

/** Occasional jobs for someone's own library, out of the way of browsing it. */
function LibraryMenu() {
  const { open, setOpen, root } = useDropdown();

  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label="Library options"
        onClick={() => setOpen(!open)}
        className="block rounded-full p-2.5 text-neutral-600 transition hover:bg-teal-500/10 dark:text-teal-100/60"
      >
        <Menu aria-hidden className="size-5" />
      </button>
      {open && (
        <div className={`${dropdownMenu} w-52`}>
          <Link to="/duplicates" className={dropdownItem}>
            <CopyCheck aria-hidden className="size-4" />
            Find duplicates
          </Link>
        </div>
      )}
    </div>
  );
}

function LibraryHeader({ profile }: { profile: Profile }) {
  const owns = useOwns(profile.did);

  return (
    <div className="mb-6 flex items-center justify-between gap-4">
      <Link
        to="/profile/$handle"
        params={{ handle: profilePath(profile, profile.did) }}
        className="group inline-flex min-w-0 items-center gap-4"
      >
        <Avatar profile={profile} size={56} />
        <span className="min-w-0">
          <span className="block truncate text-sm text-neutral-600 group-hover:underline dark:text-teal-100/60">
            {displayName(profile, profile.did)}
          </span>
          <h1 className="font-display text-3xl font-medium">Library</h1>
        </span>
      </Link>
      {owns && <LibraryMenu />}
    </div>
  );
}

/** What a library is narrowed to, whose it is, and the ways back out. */
function MusicHeader({
  profile,
  search,
  music: { artist, track, release },
  about,
}: {
  profile: Profile;
  search: LibrarySearch;
  music: Music;
  /** Its names and cover, once loaded; the URL's names until then. */
  about?: MusicNames;
}) {
  const handle = profilePath(profile, profile.did);
  const range = rangeSearch(search);
  const key = JSON.stringify([profile.did, artist, track, release]);
  // They're the same in every range, so they stay while the next one loads.
  const [known, setKnown] = useState<{ key: string; names: MusicNames }>();
  useEffect(() => {
    if (about) setKnown({ key, names: about });
  }, [key, about]);
  const names = about ?? (known?.key === key ? known.names : undefined);
  const by = names?.artist ?? artist;
  const title = track
    ? (names?.trackName ?? track)
    : release
      ? (names?.releaseName ?? release)
      : by;
  const link =
    "text-sm font-medium text-teal-700 hover:underline dark:text-teal-300";

  return (
    <div className="mb-6">
      <Link
        to="/profile/$handle/library"
        params={{ handle }}
        search={range}
        className="group mb-4 inline-flex max-w-full items-center gap-2 text-sm text-neutral-600 dark:text-teal-100/60"
      >
        <Avatar profile={profile} size={24} />
        <span className="truncate group-hover:underline">
          {displayName(profile, profile.did)}'s library
        </span>
      </Link>
      <div className="flex items-center gap-4 sm:gap-6">
        <Cover
          key={names?.releaseMbId}
          releaseMbId={names?.releaseMbId}
          size={112}
        />
        <div className="min-w-0">
          <h1 className="font-display break-words text-3xl font-medium sm:text-4xl">
            {title}
          </h1>
          {(track || release) && (
            <p className="mt-1 break-words text-lg">
              {names?.creditOnly ? (
                by
              ) : (
                <LibraryLink
                  handle={handle}
                  search={range}
                  music={{ artist: by }}
                >
                  {by}
                </LibraryLink>
              )}
            </p>
          )}
          {track && release && (
            <p className="mt-1 break-words text-sm text-neutral-600 dark:text-teal-100/60">
              Only listens on{" "}
              <LibraryLink handle={handle} search={range} music={{ artist, release }}>
                {names?.releaseName ?? release}
              </LibraryLink>
              .{" "}
              <LibraryLink
                handle={handle}
                search={range}
                music={{ artist, track }}
                className={link}
              >
                Show all
              </LibraryLink>
            </p>
          )}
          <p className="mt-2">
            {track ? (
              <Link
                to="/track/$artist/$track"
                params={{ artist: by, track: title }}
                className={link}
              >
                Everyone's listens
              </Link>
            ) : release ? (
              <Link
                to="/album/$artist/$album"
                params={{ artist: by, album: title }}
                className={link}
              >
                Everyone's listens
              </Link>
            ) : (
              <Link
                to="/artist/$artist"
                params={{ artist: by }}
                className={link}
              >
                Everyone's listens
              </Link>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

/** Every page of a list up to `count` plays, as one page. */
async function playsUpTo(filter: PlaysFilter, count: number) {
  let all = await getPlays({ data: filter });
  while (all.cursor && all.plays.length < count) {
    const { plays, ...next } = await getPlays({
      data: { ...filter, cursor: all.cursor },
    });
    all = { ...next, plays: [...all.plays, ...plays] };
  }

  return all;
}

/** Someone's library between two days: all of it, or one artist, album or track of it. */
export function LibraryPage({
  profile,
  search,
  music,
}: {
  profile: Profile;
  search: LibrarySearch;
  music?: Music;
}) {
  const { from, to, range: chosen, tab = "listens" } = search;
  const navigate = useNavigate();
  const { did } = profile;
  const tabs = libraryTabs(music);

  const preset = from || to ? undefined : (chosen ?? DEFAULT_PRESET);
  const error = preset ? undefined : dateRangeError({ from, to });
  // Refreshing after midnight should keep the open editor and its date range.
  const presetDays = useMemo(() => preset && daysOfPreset(preset), [preset]);
  const days = presetDays ?? { from, to };
  const range = { did, ...(error ? {} : playTimesOf(days)), music };
  const key = JSON.stringify([did, range.since, range.until, music]);

  // Editing a listen can change every figure and ranking. The whole library's
  // list already shows the edit, but one of an artist, album or track can lose
  // the listen, or others on its album, so that's read again as far as it was.
  const [edits, setEdits] = useState(0);
  const [listed, setListed] = useState<{ key: string; count: number }>();
  const counted = { enabled: !error, version: edits };
  const fresh = edits > 0 || undefined;
  const history = useLoaded(
    key,
    () =>
      getActorHistory({
        data: { ...range, timeZone: localTimeZone(), fresh },
      }),
    counted,
  );
  // Has the counts and the top of all three rankings, so tabs switch at once.
  const stats = useLoaded(
    key,
    () => getLibraryStats({ data: { ...range, fresh } }),
    counted,
  );
  const { music: _, ...times } = range;
  const filter = { ...times, ...music, library: true };
  const listens = useLoaded(
    key,
    () => playsUpTo({ ...filter, fresh }, listed?.key === key ? listed.count : 0),
    {
      enabled: !error && tab === "listens",
      version: music ? edits : 0,
    },
  );

  // What a new range leaves alone, such as the album a track's page is limited to.
  const kept = { ...search, from: undefined, to: undefined, range: undefined };
  const plays = history.data?.plays ?? stats.data?.plays;
  const perDay =
    history.data && history.data.plays / Math.max(1, history.data.days);

  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        {music ? (
          <MusicHeader
            profile={profile}
            search={search}
            music={music}
            about={stats.data?.about}
          />
        ) : (
          <LibraryHeader profile={profile} />
        )}

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_25rem]">
          {/* Above the card beside or below it, which its picker opens over. */}
          <div className="relative z-10 min-w-0 lg:order-last">
            <Card
              title="Date range"
              action={
                <DateRangePicker
                  preset={preset}
                  range={{ from, to }}
                  onPreset={(range) =>
                    void navigate({
                      to: ".",
                      search: { ...kept, range },
                      resetScroll: false,
                    })
                  }
                  onDays={(days) =>
                    void navigate({
                      to: ".",
                      search: { ...kept, ...days },
                      resetScroll: false,
                    })
                  }
                />
              }
            >
              {error ? (
                <div role="alert">
                  <Empty>{error}</Empty>
                </div>
              ) : !history.data ? (
                <Pending what="the chart" {...history} />
              ) : history.data.plays === 0 ? (
                <Empty>No listens in this date range.</Empty>
              ) : (
                <HistoryChart history={history.data} range={days} />
              )}
            </Card>
          </div>

          {!error && (
            <div className="flex min-w-0 flex-col gap-4">
              <dl className="grid grid-cols-3 gap-x-4 gap-y-3 px-1 sm:grid-cols-5">
                <Figure
                  label="Listens"
                  value={plays === undefined ? undefined : count(plays)}
                />
                <Figure
                  label="Per day"
                  value={
                    perDay === undefined
                      ? undefined
                      : perDay < 100
                        ? perDay.toFixed(1)
                        : count(Math.round(perDay))
                  }
                />
                {COUNTS.filter(({ tab }) => tabs.includes(tab)).map(
                  ({ tab, kind }) => {
                    const total = stats.data?.[`${kind}Count`];

                    return (
                      <Figure
                        key={kind}
                        label={TAB_LABELS[tab]}
                        value={total === undefined ? undefined : count(total)}
                      />
                    );
                  },
                )}
              </dl>

              <section className="min-w-0 rounded-xl border border-neutral-400/20 bg-gray-100/50 p-4 backdrop-blur-sm dark:bg-gray-900/50 sm:p-5">
                {tabs.length === 1 && (
                  <h3 className="mb-3 text-lg font-semibold">Listens</h3>
                )}
                <nav
                  aria-label="Library"
                  hidden={tabs.length === 1}
                  className="mb-4 flex w-fit max-w-full flex-wrap gap-1 rounded-full bg-black/5 p-1 dark:bg-white/5 [&[hidden]]:hidden"
                >
                  {tabs.map((name) => (
                    <Link
                      key={name}
                      to="."
                      search={(prev: Record<string, unknown>) => ({
                        ...prev,
                        tab: name,
                      })}
                      // Back undoes a change of range, not of tab.
                      replace
                      resetScroll={false}
                      aria-current={name === tab ? "page" : undefined}
                      className="rounded-full px-3 py-1 text-sm transition-colors hover:bg-black/5 aria-[current=page]:bg-teal-500 aria-[current=page]:text-white dark:hover:bg-white/10"
                    >
                      {TAB_LABELS[name]}
                    </Link>
                  ))}
                </nav>

                {/* Hidden tabs stay mounted, and keep the pages they've loaded. */}
                <div hidden={tab !== "listens"}>
                  {listens.data ? (
                    <LibraryLinks
                      value={{
                        handle: profilePath(profile, did),
                        search: rangeSearch(search),
                        release: music?.release,
                      }}
                    >
                      <PlayList
                        key={key}
                        initial={listens.data}
                        filter={filter}
                        empty="No listens in this date range."
                        byDay
                        onEdit={(count) => {
                          setListed({ key, count });
                          setEdits((n) => n + 1);
                        }}
                      />
                    </LibraryLinks>
                  ) : (
                    <Pending what="the listens" {...listens} />
                  )}
                </div>
                {COUNTS.filter(({ tab }) => tabs.includes(tab)).map(
                  ({ tab: name, ranking, kind }) => (
                    <div key={name} hidden={tab !== name}>
                      {stats.data ? (
                        <LibraryRanking
                          // A page still loading for older stats can't land in newer ones.
                          key={`${key} ${stats.version}`}
                          handle={profilePath(profile, did)}
                          range={{ ...range, fresh }}
                          search={rangeSearch(search)}
                          kind={ranking}
                          first={stats.data}
                          total={stats.data[`${kind}Count`]}
                        />
                      ) : (
                        <Pending what={name} {...stats} />
                      )}
                    </div>
                  ),
                )}
              </section>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
