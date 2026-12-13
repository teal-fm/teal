import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { usePdsAgent, useViewerDid } from "../session";

import {
  getReactions,
  getSocialFeed,
  getToday,
  type MusicTarget,
  type ReactionSummary,
  type SocialPostView,
  type TodayView,
} from "./api";
import { dedupeMoments } from "./today";
import {
  addReaction,
  removeReaction,
  withViewerReaction,
  type ReactionSubject,
} from "./reactions";
import { togglePostAction, withPostAction, type PostAction } from "./postActions";
import { matchesMusic, trackViewToPlayView } from "./social";
import { FIRST_PAGE } from "../query";

export const keys = {
  today: (viewer?: string) => ["today", viewer ?? null] as const,
  musicPosts: (viewer: string | undefined, target: MusicTarget) => ["music-posts", viewer ?? null, target] as const,
  feed: (viewer?: string) => ["feed", viewer ?? null] as const,
  reactions: (subject: string, viewer?: string) => ["reactions", subject, viewer ?? null] as const,
};

export { useViewerDid };

export function useTodayQuery() {
  const viewer = useViewerDid();

  return useQuery({
    queryKey: keys.today(viewer),
    queryFn: () => getToday(viewer),
    select: (today) => ({
      ...today,
      moments: dedupeMoments(today.moments),
      heatingUp: dedupeMoments(today.heatingUp),
    }),
    refetchInterval: 60_000,
  });
}

type FeedPage = Awaited<ReturnType<typeof getSocialFeed>>;

export function feedOptions(viewer?: string) {
  return infiniteQueryOptions({
    queryKey: keys.feed(viewer),
    queryFn: ({ pageParam }) => getSocialFeed(20, pageParam, viewer),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (last: FeedPage) => last.cursor,
  });
}

export function useFeedQuery() {
  return useInfiniteQuery(feedOptions(useViewerDid()));
}

/** Applies `update` to the reactions of `subjectUri` wherever it is cached. */
function patchReactions(
  client: ReturnType<typeof useQueryClient>,
  viewer: string | undefined,
  subjectUri: string,
  update: (summaries: ReactionSummary[]) => ReactionSummary[],
) {
  client.setQueryData<TodayView>(keys.today(viewer), (today) =>
    today && {
      ...today,
      listening: today.listening.map((l) =>
        l.playUri === subjectUri ? { ...l, reactions: update(l.reactions) } : l,
      ),
    },
  );
  patchPostCopies(client, viewer, subjectUri, (post) => ({ ...post, reactions: update(post.reactions ?? []) }));
  client.setQueryData<ReactionSummary[]>(keys.reactions(subjectUri, viewer), (summaries) => summaries && update(summaries));
}

/** The reactions on one subject, for pages (like a listen) whose views don't carry them. */
export function useReactionsQuery(subject?: string) {
  const viewer = useViewerDid();

  return useQuery({
    queryKey: keys.reactions(subject ?? "", viewer),
    queryFn: () => getReactions(subject!, viewer).then((r) => r.summary),
    enabled: !!subject,
  });
}

/**
 * Toggles the viewer's `emoji` reaction on a subject. The cache updates at once;
 * a failed write restores it.
 */
export function useToggleReaction() {
  const client = useQueryClient();
  const agent = usePdsAgent();
  const viewer = useViewerDid();

  return useMutation({
    mutationFn: async (input: {
      subject: ReactionSubject;
      emoji: string;
      existing?: string;
    }) => {
      if (!agent) throw new Error("Sign in to react.");

      if (input.existing) {
        await removeReaction(agent, input.existing);

        return undefined;
      }

      return addReaction(agent, input.subject, input.emoji);
    },
    onMutate: async ({ subject, emoji, existing }) => {
      const pending = existing ? undefined : "pending";
      patchReactions(client, viewer, subject.uri, (s) =>
        withViewerReaction(s, emoji, pending),
      );
    },
    onSuccess: (uri, { subject, emoji }) => {
      if (uri) {
        patchReactions(client, viewer, subject.uri, (s) =>
          withViewerReaction(s, emoji, uri),
        );
      }
    },
    onError: (_error, { subject, emoji, existing }) => {
      patchReactions(client, viewer, subject.uri, (s) =>
        withViewerReaction(s, emoji, existing),
      );
    },
  });
}

/**
 * Drops a deleted post from every cached list straight away. The index takes a
 * moment to catch up, so a refetch alone would bring it back.
 */
export function forgetPost(client: ReturnType<typeof useQueryClient>, uri: string, parentUri?: string) {
  const keep = (post: SocialPostView) => post.uri !== uri;

  for (const key of [["feed"], ["actor-posts"], ["music-posts"]]) {
    client.setQueriesData<InfiniteData<FeedPage>>({ queryKey: key }, (pages) =>
      pages && { ...pages, pages: pages.pages.map((page) => ({ ...page, items: page.items.filter(keep) })) },
    );
  }

  client.setQueriesData<SocialPostView[]>({ queryKey: ["replies"] }, (replies) => replies?.filter(keep));
  client.removeQueries({ queryKey: ["post", uri] });
  client.removeQueries({ queryKey: ["post-song", uri] });

  if (parentUri) bumpReplyCount(client, parentUri, -1);
}

/** Changes a post's reply count everywhere it's cached: its page, feeds, and profile lists. */
function bumpReplyCount(client: ReturnType<typeof useQueryClient>, uri: string, by: number) {
  const bump = (post: SocialPostView) => (post.uri === uri ? { ...post, replyCount: Math.max(0, post.replyCount + by) } : post);
  client.setQueriesData<SocialPostView>({ queryKey: ["post", uri] }, (post) => post && bump(post));

  for (const key of [["feed"], ["actor-posts"], ["music-posts"]]) {
    client.setQueriesData<InfiniteData<FeedPage>>({ queryKey: key }, (pages) =>
      pages && { ...pages, pages: pages.pages.map((page) => ({ ...page, items: page.items.map(bump) })) },
    );
  }
}

/**
 * Shows a post you just published without waiting for the index: a new post leads
 * your feed and your profile's posts; a reply joins its thread and bumps the count.
 */
export function rememberPost(client: ReturnType<typeof useQueryClient>, viewer: string, post: SocialPostView) {
  client.setQueryData(["post", post.uri, viewer], post);
  const song = trackViewToPlayView(post.track);
  client.setQueryData(["post-song", post.uri], song);

  if (post.replyParentUri) {
    client.setQueriesData<SocialPostView[]>({ queryKey: ["replies", post.replyParentUri] }, (replies) =>
      replies && !replies.some((r) => r.uri === post.uri) ? [...replies, post] : replies,
    );
    bumpReplyCount(client, post.replyParentUri, 1);

    return;
  }

  const prepend = (pages: InfiniteData<FeedPage> | undefined) =>
    pages && {
      ...pages,
      pages: pages.pages.map((page, i) => (i === 0 ? { ...page, items: [post, ...page.items.filter((p) => p.uri !== post.uri)] } : page)),
    };

  const matchingPages = client.getQueryCache().findAll({ queryKey: ["music-posts", viewer] });

  for (const { queryKey } of matchingPages) {
    // SAFETY: keys.musicPosts stores the page's MusicTarget at index 2.
    const target = queryKey[2] as MusicTarget;

    if (!matchesMusic(song, target)) continue;
    void client.cancelQueries({ queryKey });
    client.setQueryData<InfiniteData<FeedPage>>(queryKey, (pages) =>
      prepend(pages) ?? { pages: [{ items: [post] }], pageParams: [undefined] },
    );
  }

  client.setQueryData<InfiniteData<FeedPage>>(keys.feed(viewer), prepend);
  client.setQueryData<InfiniteData<FeedPage>>(["actor-posts", viewer, viewer], prepend);
}

/** Keep a viewer's feed, threads, profile and music pages consistent while the index catches up. */
function patchPostCopies(
  client: ReturnType<typeof useQueryClient>,
  viewer: string | undefined,
  uri: string,
  update: (post: SocialPostView) => SocialPostView,
) {
  const patch = (post: SocialPostView) => post.uri === uri ? update(post) : post;
  const account = viewer ?? null;

  for (const [key, index] of [["feed", 1], ["actor-posts", 2], ["music-posts", 1]] as const) {
    client.setQueriesData<InfiniteData<FeedPage>>(
      { queryKey: [key], predicate: ({ queryKey }) => queryKey[index] === account },
      (data) => data && { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map(patch) })) },
    );
  }

  client.setQueryData<SocialPostView>(["post", uri, account], (post) => post && patch(post));
  client.setQueriesData<SocialPostView[]>({ queryKey: ["replies"], predicate: ({ queryKey }) => queryKey[2] === account }, (data) => data?.map(patch));
}

export function usePostAction() {
  const client = useQueryClient();
  const viewer = useViewerDid();
  const agent = usePdsAgent();

  return useMutation({
    mutationFn: async ({ post, action }: { post: SocialPostView; action: PostAction }) => {
      if (!agent || agent.did !== viewer) throw new Error("Sign in to interact with this post.");

      return togglePostAction(agent, post, action);
    },
    onSuccess: (uri, { post, action }) => {
      patchPostCopies(client, viewer, post.uri, (copy) => withPostAction(copy, action, uri));

      if (action === "repost" && viewer) {
        client.setQueryData<InfiniteData<FeedPage>>(["actor-posts", viewer, viewer], (data) =>
          data && { ...data, pages: data.pages.map((page, i) => {
            const items = page.items.filter((item) => item.uri !== post.uri);

            if (i === 0 && (uri || post.authorDid === viewer)) {
              items.unshift({ ...withPostAction(post, action, uri), repostedBy: uri ? viewer : undefined });
            }

            return { ...page, items };
          }) },
        );
      }
    },
  });
}
