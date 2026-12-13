import { albumsQuery, TopAlbums } from "~/components/music/TopAlbums";
import { infiniteQueryOptions, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, ListMusic, Plus, SquarePen, TrendingUp } from "lucide-react";
import type { PlayView } from "@teal/lexicons/src/fm/teal/feed/defs";
import { useDisplayActor } from "@teal/client/hooks/useDisplayActor";
import { FIRST_PAGE } from "@teal/client/query";
import { displayArtists, getLatestPlays, getListeningCalendar, getTopArtists } from "@teal/client/teal/api";
import { lastDays } from "@teal/client/teal/calendar";
import { countLabel } from "@teal/client/teal/music";
import { useViewerDid } from "@teal/client/teal/queries";
import { listenHref, musicArtistHref, musicTrackHref } from "@teal/client/teal/routes";
import { shortAgo } from "@teal/client/teal/today";
import { A, AmbientScreen, Avatar, Button, Cover, ErrorNotice, Glass, Heading, LinkButton, Loading, Notice } from "~/ds";
import { once, serverAwait } from "~/lib/meta";

const latestQuery = infiniteQueryOptions({
  queryKey: ["latest-scrobbles"],
  queryFn: ({ pageParam }) => getLatestPlays(12, pageParam),
  initialPageParam: FIRST_PAGE,
  getNextPageParam: (page) => page.cursor,
});

const artistsQuery = { queryKey: ["top-artists"], queryFn: () => getTopArtists(10) };

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: "Teal · Your music diary" }] }),
  loader: ({ context: { queryClient } }) =>
    serverAwait(async () => {
      await Promise.all([
        queryClient.ensureInfiniteQueryData(once(latestQuery)),
        queryClient.ensureQueryData(once(albumsQuery)),
        queryClient.ensureQueryData(once(artistsQuery)),
      ]);
    }),
  component: Home,
});

function Week({ viewer }: { viewer: string }) {
  const [from, to] = lastDays(7);

  const week = useQuery({
    queryKey: ["home-week", viewer, from, to],
    queryFn: () => getListeningCalendar(viewer, from, to),
  });

  const count = week.data?.days.reduce((total, day) => total + day.playCount, 0);

  return (
    <>
      <h1 className="home-title">Your week in music</h1>
      {week.isError ? (
        <button type="button" onClick={() => week.refetch()} className="mt-3 underline">
          Retry weekly stats
        </button>
      ) : (
        <p className="mt-3 text-lg font-semibold">
          {count === undefined ? "Loading your week…" : `${countLabel(count, "scrobble")} in the last 7 days`}
        </p>
      )}
      <div className="mt-6 flex flex-wrap gap-2">
        <LinkButton href="/library" icon={ListMusic} label="My library" className="bg-[#122e29] text-white" />
        <LinkButton href="/stamp" icon={Plus} label="Add a listen" className="bg-white text-[#122e29]" />
      </div>
    </>
  );
}

function Welcome() {
  const viewer = useViewerDid();

  return (
    <section className="welcome">
      <div className="relative z-1">
        {viewer ? (
          <Week viewer={viewer} />
        ) : (
          <>
            <h1 className="home-title">
              Track your music.
              <br />
              <span className="text-[#007361]">Find your people.</span>
            </h1>
            <p className="mt-3 max-w-[420px] text-[15px] leading-snug font-medium sm:text-[17px]">
              Keep a record of every listen and share the songs you love with friends.
            </p>
            <A
              href="/auth/login"
              className="mt-5 inline-flex items-center gap-3 rounded-full bg-[#142d2a] px-5 py-3 text-[15px] font-bold text-white transition-colors hover:bg-[#00584e]"
            >
              Get started <ArrowRight size={18} aria-hidden />
            </A>
          </>
        )}
      </div>
      <img src="/groove.svg" alt="" className="groove" />
    </section>
  );
}

function Recent({ play }: { play: PlayView }) {
  const actor = useDisplayActor(play.author, play.authorDid);
  const artists = displayArtists(play);
  const href = musicTrackHref(artists, play.releaseName, play.trackName, play.uri);

  return (
    <li className="flex items-center gap-3 border-b border-hair py-3 last:border-b-0">
      <A href={href} aria-label={play.trackName}>
        <Cover releaseMbId={play.releaseMbId} label={play.releaseName ?? play.trackName} size={46} radius={8} />
      </A>
      <div className="flex min-w-0 flex-1 flex-col">
        <A href={href} className="truncate text-[15px] font-bold hover:text-tint">
          {play.trackName}
        </A>
        {play.artists[0] ? (
          <A
            href={musicArtistHref(play.artists[0].artistName, play.artists[0].artistMbId)}
            className="truncate text-sm text-ink-2 hover:underline"
          >
            {artists}
          </A>
        ) : (
          <span className="text-sm text-ink-2">Unknown artist</span>
        )}
      </div>
      <A
        href={actor.href}
        className="flex shrink-0 items-center gap-2 text-sm font-medium hover:text-tint sm:w-[28%]"
        aria-label={actor.name || "Listener profile"}
      >
        <Avatar did={actor.did} avatar={actor.avatar} name={actor.name} size={27} />
        <span className="hidden truncate sm:block">{actor.name}</span>
      </A>
      <A
        href={listenHref(play.authorDid, play.rkey) ?? href}
        className="min-w-12 text-right text-[13px] text-ink-2 hover:underline"
        aria-label={`View listen of ${play.trackName}`}
      >
        <time dateTime={play.playedTime} suppressHydrationWarning>
          {play.playedTime && shortAgo(play.playedTime)}
        </time>
      </A>
    </li>
  );
}

function RecentScrobbles() {
  const latest = useInfiniteQuery({
    ...latestQuery,
    refetchInterval: (query) => (query.state.data?.pages.length === 1 ? 60_000 : false),
  });

  const plays = latest.data?.pages.flatMap((page) => page.plays) ?? [];

  return (
    <section className="min-w-0">
      <Heading className="mb-4 flex items-center gap-2.5">
        <ListMusic className="text-tint" size={23} aria-hidden />
        Recent scrobbles
      </Heading>
      {latest.isLoading ? <Loading /> : !plays.length && !latest.isError ? <Notice title="No scrobbles yet" /> : null}
      {plays.length > 0 ? (
        <Glass className="px-4 py-1 sm:px-5">
          <ul>
            {plays.map((play) => (
              <Recent key={play.uri} play={play} />
            ))}
          </ul>
          {latest.hasNextPage ? (
            <div className="flex justify-center border-t border-hair py-3">
              <Button
                variant="plain"
                size="sm"
                label="Load more"
                loading={latest.isFetchingNextPage}
                onClick={() => latest.fetchNextPage()}
              />
            </div>
          ) : null}
        </Glass>
      ) : null}
      {latest.isError ? <ErrorNotice title="Scrobbles didn’t load" onRetry={() => latest.refetch()} /> : null}
    </section>
  );
}

export function TopArtists() {
  const artists = useQuery(artistsQuery);
  const max = artists.data?.artists[0]?.playCount || 1;

  return (
    <section>
      <Heading className="mb-4 flex items-center gap-2.5">
        <TrendingUp className="text-tint" size={23} aria-hidden />
        Top artists
      </Heading>
      {artists.isLoading ? (
        <Loading />
      ) : artists.isError ? (
        <ErrorNotice title="Artists didn’t load" onRetry={() => artists.refetch()} />
      ) : !artists.data?.artists.length ? (
        <Notice title="No artists ranked yet" />
      ) : (
        <Glass className="px-5 py-2">
          <ol>
            {artists.data.artists.map(({ name, mbid, playCount }, i) => (
              <li key={mbid ?? name}>
                <A
                  href={musicArtistHref(name || "", mbid)}
                  className="group flex items-center gap-3 py-3"
                  aria-label={`${i + 1}. ${name}, ${playCount} scrobbles`}
                >
                  <span className="w-5 text-center text-sm font-semibold text-ink-2 tabular-nums">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[15px] font-bold group-hover:text-tint">{name}</span>
                      <span className="text-sm text-ink-2 tabular-nums">{playCount?.toLocaleString()}</span>
                    </div>
                    <div className="mt-2 h-1.5 rounded-full bg-fill">
                      <div className="h-full rounded-full bg-[#29b69d]" style={{ width: `${(100 * (playCount ?? 0)) / max}%` }} />
                    </div>
                  </div>
                </A>
              </li>
            ))}
          </ol>
        </Glass>
      )}
    </section>
  );
}

function Home() {
  const viewer = useViewerDid();

  return (
    <AmbientScreen>
      <main className="site-width flex flex-col gap-7 pt-5 pb-28 sm:gap-9 sm:pt-8 nav:pb-16">
        <Welcome />
        <TopAlbums />
        <div className="grid items-start gap-8 md:grid-cols-[minmax(0,1.85fr)_minmax(280px,1fr)]">
          <RecentScrobbles />
          <aside className="flex min-w-0 flex-col gap-6">
            <TopArtists />
            <Glass className="flex flex-col gap-3 p-5">
              <Heading>Community</Heading>
              <p className="text-[15px] text-ink-2">See what people are playing and join the conversation.</p>
              <div className="flex flex-wrap gap-2">
                <LinkButton href="/community" label="View posts" size="sm" />
                {viewer ? <LinkButton href="/compose" label="Post a song" icon={SquarePen} size="sm" variant="secondary" /> : null}
              </div>
            </Glass>
          </aside>
        </div>
      </main>
    </AmbientScreen>
  );
}
