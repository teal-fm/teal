import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

import { Avatar } from "~/components/Avatar";
import { Card, Empty } from "~/components/Card";
import { DateRangePicker } from "~/components/DateRangePicker";
import { Header } from "~/components/Header";
import { HistoryChart } from "~/components/HistoryChart";
import { LibraryRanking } from "~/components/LibraryRanking";
import { PlayList } from "~/components/PlayList";
import {
  getActorHistory,
  getLibraryProfile,
  getLibraryStats,
  getPlays,
} from "~/lib/api";
import {
  dateRangeError,
  dateRangeOf,
  daysOfPreset,
  DEFAULT_PRESET,
  localTimeZone,
  playTimesOf,
  presetOf,
  type DateRange,
  type Preset,
} from "~/lib/dateRange";
import { count, displayName, profilePath } from "~/lib/format";

const TABS = ["listens", "artists", "albums", "tracks"] as const;
type Tab = (typeof TABS)[number];

const TAB_LABELS: Record<Tab, string> = {
  listens: "Listens",
  artists: "Artists",
  albums: "Albums",
  tracks: "Tracks",
};

/** Fixed days when from or to is set, otherwise a preset; defaults are left out. */
interface LibrarySearch extends DateRange {
  range?: Preset;
  tab?: Tab;
}

export const Route = createFileRoute("/profile_/$handle/library")({
  validateSearch: (search: Record<string, unknown>): LibrarySearch => {
    const days = dateRangeOf(search);
    const range = presetOf(search.range);
    const tab = TABS.find((name) => name === search.tab) ?? "listens";

    // Left out, a key would keep whatever the URL has; undefined replaces it.
    return {
      from: days.from,
      to: days.to,
      range:
        days.from || days.to || range === DEFAULT_PRESET ? undefined : range,
      tab: tab === "listens" ? undefined : tab,
    };
  },
  // Only who it is. The browser loads the rest, since the server can't know
  // which time zone the visitor's days are in.
  loader: ({ params }) => getLibraryProfile({ data: { actor: params.handle } }),
  head: ({ loaderData }) => ({
    meta: [
      {
        title: `${loaderData ? displayName(loaderData, loaderData.did) : "Listener"}'s library · teal.fm`,
      },
    ],
  }),
  component: LibraryPage,
});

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

function LibraryPage() {
  const profile = Route.useLoaderData();
  const { from, to, range: chosen, tab = "listens" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { did } = profile;
  const name = displayName(profile, did);

  const preset = from || to ? undefined : (chosen ?? DEFAULT_PRESET);
  const error = preset ? undefined : dateRangeError({ from, to });
  // Worked out once: refreshing after an edit made past midnight would
  // otherwise move the range, and take the open editor away with the list.
  const presetDays = useMemo(() => preset && daysOfPreset(preset), [preset]);
  const days = presetDays ?? { from, to };
  const range = { did, ...(error ? {} : playTimesOf(days)) };
  const key = `${did} ${range.since} ${range.until}`;

  // Editing a listen can change every figure and ranking. The list itself
  // already shows the edit.
  const [edits, setEdits] = useState(0);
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
  const listens = useLoaded(key, () => getPlays({ data: range }), {
    enabled: !error && tab === "listens",
  });

  const plays = history.data?.plays ?? stats.data?.plays;
  const perDay =
    history.data && history.data.plays / Math.max(1, history.data.days);

  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <Link
          to="/profile/$handle"
          params={{ handle: profilePath(profile, did) }}
          className="group mb-6 inline-flex max-w-full items-center gap-4"
        >
          <Avatar profile={profile} size={56} />
          <span className="min-w-0">
            <span className="block truncate text-sm text-neutral-600 group-hover:underline dark:text-teal-100/60">
              {name}
            </span>
            <h1 className="font-display text-3xl font-medium">Library</h1>
          </span>
        </Link>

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
                      search: ({ tab }) => ({ tab, range }),
                      resetScroll: false,
                    })
                  }
                  onDays={(days) =>
                    void navigate({
                      search: ({ tab }) => ({ tab, ...days }),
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
                {(["artist", "release", "track"] as const).map((kind) => {
                  const total = stats.data?.[`${kind}Count`];

                  return (
                    <Figure
                      key={kind}
                      label={
                        {
                          artist: "Artists",
                          release: "Albums",
                          track: "Tracks",
                        }[kind]
                      }
                      value={total === undefined ? undefined : count(total)}
                    />
                  );
                })}
              </dl>

              <section className="min-w-0 rounded-xl border border-neutral-400/20 bg-gray-100/50 p-4 backdrop-blur-sm dark:bg-gray-900/50 sm:p-5">
                <nav
                  aria-label="Library"
                  className="mb-4 flex w-fit max-w-full flex-wrap gap-1 rounded-full bg-black/5 p-1 dark:bg-white/5"
                >
                  {TABS.map((name) => (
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
                    <PlayList
                      key={key}
                      initial={listens.data}
                      filter={range}
                      empty="No listens in this date range."
                      byDay
                      onEdit={() => setEdits((n) => n + 1)}
                    />
                  ) : (
                    <Pending what="the listens" {...listens} />
                  )}
                </div>
                {(["artists", "releases", "tracks"] as const).map((kind) => (
                  <div
                    key={kind}
                    hidden={tab !== (kind === "releases" ? "albums" : kind)}
                  >
                    {stats.data ? (
                      <LibraryRanking
                        // A page still loading for older stats can't land in newer ones.
                        key={`${key} ${stats.version}`}
                        range={{ ...range, fresh }}
                        kind={kind}
                        first={stats.data}
                        total={
                          {
                            artists: stats.data.artistCount,
                            releases: stats.data.releaseCount,
                            tracks: stats.data.trackCount,
                          }[kind]
                        }
                      />
                    ) : (
                      <Pending
                        what={kind === "releases" ? "albums" : kind}
                        {...stats}
                      />
                    )}
                  </div>
                ))}
              </section>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
