import { useState, type ReactNode } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { SquarePen } from "lucide-react";
import type { PlayView } from "@teal/lexicons/src/fm/teal/feed/defs";
import { FIRST_PAGE } from "@teal/client/query";
import {
  getMusicListeners,
  getSocialFeed,
  type ArtistListenerPeriod,
  type MusicTarget,
  type SocialPostView,
} from "@teal/client/teal/api";
import { LISTENER_PERIODS } from "@teal/client/teal/music";
import { keys, rememberPost, useViewerDid } from "@teal/client/teal/queries";
import { matchesMusic, trackViewToPlayView } from "@teal/client/teal/social";
import { Button, Choices, Dialog, ErrorNotice, Glass, Heading, LinkButton, Loading, Section } from "~/ds";
import { Composer } from "~/components/compose/Composer";
import { PostCard } from "~/components/today/PostCard";
import { ReleaseComposer, type ReleaseChoices } from "./ReleaseComposer";
import { Leaderboard } from "./Leaderboard";

function Listeners({ target }: { target: Exclude<MusicTarget, { kind: "artist" }> }) {
  const [period, setPeriod] = useState<ArtistListenerPeriod>("all");
  const enabled = !!target.mbid || !!target.artist;

  const people = useInfiniteQuery({
    queryKey: ["music-listeners", target, period],
    queryFn: ({ pageParam }) => getMusicListeners(target, period, pageParam),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (page) => page.cursor,
    enabled,
  });

  const listeners = people.data?.pages.flatMap((p) => p.listeners) ?? [];

  return (
    <Section title="Top listeners" panel>
      <Choices label="Ranking period" value={period} onChange={setPeriod} options={LISTENER_PERIODS} />
      {!enabled ? (
        <p className="mt-4 text-sm text-ink-2">A recording or artist is needed to match listeners.</p>
      ) : people.isLoading ? (
        <Loading className="py-6" />
      ) : people.isError ? (
        <ErrorNotice title="Listeners didn’t load" onRetry={() => people.refetch()} />
      ) : listeners.length ? (
        <Leaderboard listeners={listeners} />
      ) : (
        <p className="mt-4 text-sm text-ink-2">No listeners in this period yet.</p>
      )}
      {people.hasNextPage ? (
        <Button
          variant="secondary"
          size="sm"
          label="More listeners"
          loading={people.isFetchingNextPage}
          onClick={() => people.fetchNextPage()}
        />
      ) : null}
    </Section>
  );
}

type MusicContext = ReleaseChoices & { target: MusicTarget; track?: PlayView; source?: SocialPostView };

function Posts({ target, track, source, album, releases }: MusicContext) {
  const viewer = useViewerDid();
  const client = useQueryClient();
  const [composing, setComposing] = useState(false);
  const canChoose = track || album || releases?.length;
  const queryKey = keys.musicPosts(viewer, target);
  const enabled = target.kind !== "track" || !!target.mbid || !!target.artist;

  const feed = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => getSocialFeed(5, pageParam, viewer, undefined, target),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (page) => page.cursor,
    enabled,
  });

  const posts = new Map<string, SocialPostView>();

  if (source && (matchesMusic(trackViewToPlayView(source.track), target) || !enabled)) posts.set(source.uri, source);

  for (const page of feed.data?.pages ?? []) {
    for (const item of page.items) posts.set(item.uri, item);
  }

  const published = (post: SocialPostView) => {
    rememberPost(client, post.authorDid, post);
    setComposing(false);
  };

  return (
    <section className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Heading>Posts</Heading>
        {canChoose ? (
          <Button icon={SquarePen} label={track ? "Post this song" : "Post a song"} size="sm" onClick={() => setComposing(true)} />
        ) : (
          <LinkButton icon={SquarePen} label="Post a song" size="sm" href="/compose" />
        )}
      </div>
      {composing ? (
        <Dialog
          title={target.name}
          description={track?.artists.map((a) => a.artistName).join(", ")}
          onClose={() => setComposing(false)}
        >
          {!viewer || track ? (
            <Composer track={track} onPublished={published} />
          ) : (
            <ReleaseComposer target={target} album={album} releases={releases} onPublished={published} />
          )}
        </Dialog>
      ) : null}
      {Array.from(posts.values(), (post) => (
        <PostCard key={post.uri} post={post} />
      ))}
      {feed.isLoading ? (
        <Loading className="py-8" />
      ) : feed.isError ? (
        <ErrorNotice title="Posts didn’t load" onRetry={() => feed.refetch()} />
      ) : !posts.size ? (
        <Glass className="p-5 text-[15px] text-ink-2">
          {!enabled ? "A recording or artist is needed to match posts." : `No posts about this ${target.kind} yet.`}
        </Glass>
      ) : null}
      {feed.hasNextPage ? (
        <Button
          label="More posts"
          variant="secondary"
          size="sm"
          loading={feed.isFetchingNextPage}
          onClick={() => feed.fetchNextPage()}
        />
      ) : null}
    </section>
  );
}

export function MusicCommunity({ children, ...context }: MusicContext & { children?: ReactNode }) {
  const { target } = context;

  return (
    <div className="grid min-w-0 items-start gap-5 nav:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] nav:gap-6">
      {target.kind === "artist" ? children : <Listeners target={target} />}
      <Posts key={JSON.stringify(target)} {...context} />
    </div>
  );
}
