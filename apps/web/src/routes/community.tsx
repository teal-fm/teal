import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, ChevronUp, SquarePen } from "lucide-react";
import type { PlayView } from "@teal/lexicons/src/fm/teal/feed/defs";
import { useDisplayActor } from "@teal/client/hooks/useDisplayActor";
import { musicTrackHref } from "@teal/client/teal/routes";
import { displayArtists, getLatestPlays, type ListeningView, type SocialPostView } from "@teal/client/teal/api";
import { feedOptions, useFeedQuery, useTodayQuery, useViewerDid } from "@teal/client/teal/queries";
import { useTodaySeen } from "@teal/client/todaySeen";
import {
  A,
  AmbientScreen,
  Avatar,
  ErrorNotice,
  Heading,
  IconButton,
  LinkButton,
  Loading,
  Notice,
  Section,
  useDocumentTitle,
} from "~/ds";
import { TodayRailGrid, TodayStrip } from "~/components/today/Collapsed";
import { deckItems, type DeckItem } from "~/components/today/DeckCard";
import { HeatingRail, HeatingShelf } from "~/components/today/HeatingUp";
import { ListeningDeck, type ListeningDeckHandle } from "~/components/today/ListeningDeck";
import { PostCard } from "~/components/today/PostCard";
import { Weave, weaveWorthy } from "~/components/today/Weave";
import { useEndReached } from "~/hooks/useEndReached";
import { once, serverAwait } from "~/lib/meta";
import { useLayout } from "~/lib/media";

export const Route = createFileRoute("/community")({
  head: () => ({ meta: [{ title: "Community · Teal" }] }),
  loader: ({ context: { queryClient } }) => serverAwait(async () => {
    await queryClient.ensureInfiniteQueryData(once(feedOptions()));
  }),
  component: TodayScreen,
});

type Row =
  | { type: "post"; key: string; post: SocialPostView }
  | { type: "weave"; key: string; listen: ListeningView }
  | { type: "shelf"; key: string };

/** Today: what your circle is listening to, then song posts with listening woven in. */
function TodayScreen() {
  useDocumentTitle("Community");

  return (
    <AmbientScreen>
      <Today />
    </AmbientScreen>
  );
}

function Listener({ play }: { play: PlayView }) {
  const actor = useDisplayActor(play.author, play.authorDid);
  const artists = displayArtists(play);

  return (
    <li className="flex min-w-0 items-center gap-3 border-b border-hair py-3 last:border-0">
      <A href={actor.href} aria-label={actor.name || "Listener profile"}>
        <Avatar did={actor.did} avatar={actor.avatar} name={actor.name} size={40} />
      </A>
      <div className="min-w-0 flex-1">
        <A href={actor.href} className="block truncate text-[15px] font-bold hover:text-tint">
          {actor.name}
        </A>
        <A
          href={musicTrackHref(artists, play.releaseName, play.trackName, play.uri)}
          className="block truncate text-sm text-ink-2 hover:underline"
        >
          {[play.trackName, artists].filter(Boolean).join(" · ")}
        </A>
      </div>
    </li>
  );
}

function RecentListeners() {
  const recent = useQuery({
    queryKey: ["recent-listeners"],
    queryFn: () => getLatestPlays(50),
    refetchInterval: 60_000,
  });

  const people = new Map<string, PlayView>();

  for (const play of recent.data?.plays ?? []) {
    if (play.authorDid && !people.has(play.authorDid)) people.set(play.authorDid, play);

    if (people.size >= 6) break;
  }

  return (
    <Section title="Recent listeners" panel>
      {recent.isLoading ? (
        <Loading />
      ) : recent.isError ? (
        <ErrorNotice title="Listeners didn’t load" onRetry={() => recent.refetch()} />
      ) : people.size ? (
        <ul>
          {Array.from(people, ([did, play]) => (
            <Listener key={did} play={play} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-2">No recent scrobbles yet.</p>
      )}
    </Section>
  );
}

function Today() {
  const layout = useLayout();
  const viewer = useViewerDid();
  const today = useTodayQuery();
  const feed = useFeedQuery();
  const { collapsed, collapse, expand, markSeen } = useTodaySeen();
  const deck = useRef<ListeningDeckHandle>(null);
  const deckEnd = useRef<HTMLDivElement>(null);

  const items: DeckItem[] = useMemo(() => deckItems(today.data?.listening ?? [], today.data?.moments ?? []), [today.data]);

  const listeningNow = today.data?.listening.filter((l) => l.listeningNow).length ?? 0;
  const posts = useMemo(() => feed.data?.pages.flatMap((p) => p.items) ?? [], [feed.data]);

  // Posts lead; listening notes and the Heating up shelf are woven between them.
  const rows: Row[] = useMemo(() => {
    const weaves = weaveWorthy(today.data?.listening ?? []);
    const heating = today.data?.heatingUp ?? [];
    const out: Row[] = [];
    posts.forEach((post, i) => {
      out.push({ type: "post", key: post.uri, post });

      if ((i === 0 || i === 2 || i === 5) && weaves.length) {
        const listen = weaves.shift()!;
        out.push({ type: "weave", key: `weave-${listen.playUri}`, listen });
      }

      if (i === 1 && !layout.rail && heating.length) out.push({ type: "shelf", key: "shelf" });
    });

    return out;
  }, [posts, today.data, layout.rail]);

  // Scrolling past the deck counts as having seen Today.
  useEffect(() => {
    const node = deckEnd.current;

    if (!node) return;

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && entry.boundingClientRect.top < 0) markSeen();
    });

    observer.observe(node);

    return () => observer.disconnect();
  }, [markSeen]);

  const more = useEndReached(() => {
    if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
  }, !!feed.hasNextPage);

  const date = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

  const openToday = (index?: number) => {
    expand();
    window.scrollTo({ top: 0, behavior: "smooth" });

    if (index !== undefined) setTimeout(() => deck.current?.step(index), 50);
  };

  const showDeck = !collapsed && items.length > 0;

  return (
    <div className="mx-auto flex max-w-[71rem] flex-col items-center justify-center gap-2 pb-28 nav:flex-row nav:items-start nav:pb-16">
      <main className="w-full min-w-0 max-w-[740px]">
        <div className="pt-6 nav:pt-9">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4">
            <div className="min-w-0 flex-1">
              <Heading level={1} onBackdrop>
                Community
              </Heading>
              <p className="halo mt-0.5 text-[15px] text-ink-2" suppressHydrationWarning>
                {date}
                {listeningNow ? ` · ${listeningNow} ${listeningNow === 1 ? "friend" : "friends"} listening now` : ""}
              </p>
            </div>
            <div className="flex gap-2 pb-1">
              {layout.sidebar && showDeck && items.length > 1 ? (
                <>
                  <IconButton glass size={36} icon={ChevronLeft} label="Previous" onClick={() => deck.current?.step(-1)} />
                  <IconButton glass size={36} icon={ChevronRight} label="Next" onClick={() => deck.current?.step(1)} />
                </>
              ) : null}
              {showDeck ? <IconButton glass size={36} icon={ChevronUp} label="Hide Today" onClick={collapse} /> : null}
              <LinkButton href="/compose" size="sm" icon={SquarePen} label="Post a song" />
            </div>
          </div>

          <div className="mt-4">
            {today.isLoading ? (
              <Loading className="py-24" />
            ) : today.isError ? (
              <ErrorNotice className="mx-4" title="Today's listening didn't load" onRetry={() => today.refetch()} />
            ) : showDeck ? (
              <ListeningDeck ref={deck} items={items} wide={layout.sidebar} />
            ) : collapsed && !layout.rail && items.length > 0 ? (
              <TodayStrip items={items} onExpand={() => openToday()} />
            ) : items.length === 0 && rows.length > 0 ? (
              <Notice
                className="mx-4"
                title={viewer ? "Quiet in your circle" : "See your circle here"}
                body={
                  viewer
                    ? "Follow listeners to see what they’re playing here."
                    : "Sign in to see what the people you follow are listening to, right now."
                }
                action={viewer ? null : <LinkButton href="/auth/login" label="Sign in" size="sm" />}
              />
            ) : null}
          </div>
          <div ref={deckEnd} className="h-5" />
        </div>

        <section aria-label="Posts" className="px-4">
          {rows.map((row) =>
            row.type === "post" ? (
              <PostCard key={row.key} post={row.post} />
            ) : row.type === "weave" ? (
              <Weave key={row.key} listen={row.listen} />
            ) : (
              <HeatingShelf key={row.key} moments={today.data?.heatingUp ?? []} />
            ),
          )}
          {rows.length === 0 ? (
            feed.isLoading ? (
              <Loading />
            ) : feed.isError ? (
              <ErrorNotice title="Posts didn't load" onRetry={() => feed.refetch()} />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[24px] bg-[#bdf2e0] px-6 py-7 text-[#112e28] sm:px-8">
                <div className="flex-1">
                  <Heading className="text-[#112e28]">Share a song you love</Heading>
                  <p className="mt-2 mb-4 max-w-80 text-[15px]">
                    No posts yet. Pick a track and tell other listeners what caught your ear.
                  </p>
                  <LinkButton
                    href={viewer ? "/compose" : "/auth/login"}
                    label={viewer ? "Choose a song" : "Sign in to post"}
                    size="sm"
                    className="bg-[#142d2a] text-white"
                  />
                </div>
                <img src="/groove.svg" alt="" className="hidden w-2/5 sm:block" />
              </div>
            )
          ) : null}
          <div ref={more} />
          {feed.isFetchingNextPage ? <Loading className="py-6" /> : null}
        </section>
      </main>
      <aside
        aria-label="Listeners and activity"
        className="flex w-full max-w-[740px] flex-col gap-4 px-4 pt-4 nav:sticky nav:top-0 nav:max-h-dvh nav:w-[360px] nav:shrink-0 nav:overflow-y-auto nav:pt-9 nav:pb-10 nav:pl-0"
      >
        {layout.rail && collapsed && items.length > 0 ? <TodayRailGrid items={items} onOpen={openToday} /> : null}
        {layout.rail ? <HeatingRail moments={today.data?.heatingUp ?? []} /> : null}
        <RecentListeners />
      </aside>
    </div>
  );
}
