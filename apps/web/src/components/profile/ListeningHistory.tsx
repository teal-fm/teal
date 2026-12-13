import { useEffect, useMemo } from "react";
import { ListChecks, Plus } from "lucide-react";
import { useActorPlays } from "@teal/client/hooks/useProfile";
import { retireIndexedListens, usePendingListens } from "@teal/client/pendingListenStore";
import type { HistoryFilter } from "@teal/client/teal/api";
import { inLibrary } from "@teal/client/teal/library";
import { mergePendingListens } from "@teal/client/teal/pendingListens";
import { Button, ButtonRow, ErrorNotice, Glass, Heading, LinkButton, Loading, Notice } from "~/ds";
import { ListenRow } from "~/components/listen/ListenRow";

/** Indexed plays plus your own listens that are saved but not indexed yet. */
export function usePlaysWithPending(did: string, isSelf: boolean, filter?: HistoryFilter) {
  const query = useActorPlays(did, filter);
  const indexed = useMemo(() => query.data?.pages.flatMap((p) => p.plays) ?? [], [query.data]);
  const pending = usePendingListens(isSelf ? did : null);
  const plays = useMemo(() => mergePendingListens(did, indexed, pending), [did, indexed, pending]);

  const syncing = useMemo(() => {
    const waiting = new Set<string>();

    if (!pending.length) return waiting;
    const versions = new Map(indexed.map((play) => [play.uri, play.cid]));

    for (const { play } of pending) {
      if (play.uri && versions.get(play.uri) !== play.cid) waiting.add(play.uri);
    }

    return waiting;
  }, [pending, indexed]);

  useEffect(() => {
    if (isSelf) retireIndexedListens(did, indexed);
  }, [did, indexed, isSelf]);

  return { query, indexed, plays: filter ? plays.filter((p) => inLibrary(p, filter)) : plays, syncing };
}

/** The listening tab: someone's full history, newest first. */
export function ListeningHistory({ did, isSelf }: { did: string; isSelf: boolean }) {
  const { query, plays, syncing } = usePlaysWithPending(did, isSelf);

  if (query.isLoading) return <Loading />;

  if (query.isError) return <ErrorNotice title="Listening history didn't load" onRetry={() => query.refetch()} />;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading level={2} onBackdrop>
          Listening history
        </Heading>
        {isSelf ? (
          <ButtonRow>
            <LinkButton href="/stamp" label="Add a listen" icon={Plus} size="sm" variant="secondary" />
            <LinkButton href="/library" label="Manage scrobbles" icon={ListChecks} size="sm" />
          </ButtonRow>
        ) : null}
      </div>
      {plays.length === 0 ? (
        <Notice title="No listens yet" body={isSelf ? "Connect a scrobbler or add a listen, and your history shows up here." : "Nothing here yet."} />
      ) : (
        <Glass className="px-4">
          {plays.map((play, i) => (
            <ListenRow key={play.uri} play={play} syncing={syncing.has(play.uri ?? "")} last={i === plays.length - 1} />
          ))}
        </Glass>
      )}
      {query.hasNextPage ? (
        <Button
          label={query.isFetchingNextPage ? "Loading" : "Load more"}
          variant="secondary"
          className="self-center"
          loading={query.isFetchingNextPage}
          onClick={() => query.fetchNextPage()}
        />
      ) : null}
    </div>
  );
}
