import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { BarChart3, ChevronRight, LibraryBig, Link2, ListMusic, Pencil, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { useDebounced } from "@teal/client/hooks/useDebounced";
import { displayArtists, type HistoryFilter } from "@teal/client/teal/api";
import { inLibrary, isEditablePlay, type LibraryPlay } from "@teal/client/teal/library";
import { useViewerDid } from "@teal/client/teal/queries";
import { listenHref, musicAlbumHref, musicTrackHref } from "@teal/client/teal/routes";
import { cn } from "@teal/client/utils";
import { A, Button, ButtonRow, Choices, Cover, ErrorNotice, Glass, IconButton, LinkButton, Loading, Notice, Screen } from "~/ds";
import { EditSelection, type EditMode } from "~/components/library/EditSelection";
import { listenedAt } from "~/components/listen/ListenRow";
import { usePlaysWithPending } from "~/components/profile/ListeningHistory";
import { useAuth } from "~/lib/auth";

export const Route = createFileRoute("/library")({
  head: () => ({ meta: [{ title: "Library · Teal" }] }),
  component: Library,
});

function Library() {
  const viewer = useViewerDid();
  const status = useAuth((state) => state.status);

  if (!viewer) {
    return (
      <Screen title="Library">
        {status === "start" ? (
          <Loading />
        ) : (
          <Notice
            center
            icon={LibraryBig}
            title="Your scrobbles, all in one place"
            body="Sign in to search your listening history, fix titles in bulk and match recordings to MusicBrainz."
            action={<LinkButton href="/auth/login" label="Sign in" />}
          />
        )}
      </Screen>
    );
  }

  return (
    <Screen title="Library" width="wide" actions={<LinkButton href="/stamp" icon={Plus} label="Add a listen" size="sm" />}>
      <ButtonRow>
        <LinkButton href={`/profile/${viewer}/stats/tracks`} icon={BarChart3} label="My charts" variant="secondary" size="sm" />
        <LinkButton href={`/profile/${viewer}?tab=playlists`} icon={ListMusic} label="Playlists" variant="secondary" size="sm" />
        <LinkButton href={`/profile/${viewer}/topster`} label="Album collage" variant="secondary" size="sm" />
      </ButtonRow>
      <LibraryTools key={viewer} did={viewer} />
    </Screen>
  );
}

function LibraryTools({ did }: { did: string }) {
  const [query, setQuery] = useState("");
  const [linked, setLinked] = useState<"all" | "true" | "false">("all");
  const term = useDebounced(query.trim());
  const filter = { q: term || undefined, linked: linked === "all" ? undefined : linked };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex h-12 min-w-0 flex-[1_1_280px] items-center gap-2 rounded-xl border border-hair bg-glass px-4 focus-within:border-tint">
          <Search size={18} className="shrink-0 text-ink-2" aria-hidden />
          <input
            type="search"
            className="field-in-panel min-w-0 flex-1"
            aria-label="Search scrobbles"
            placeholder="Search tracks, artists and albums"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <Choices
          label="MusicBrainz link"
          value={linked}
          onChange={setLinked}
          options={[
            { value: "all", label: "All" },
            { value: "false", label: "Unlinked" },
            { value: "true", label: "Linked" },
          ]}
        />
      </div>
      {query.trim() !== term ? <Loading /> : <History key={JSON.stringify(filter)} did={did} filter={filter} />}
    </>
  );
}

function History({ did, filter }: { did: string; filter: HistoryFilter }) {
  const { query, plays, syncing } = usePlaysWithPending(did, true, filter);
  // Fetching all matches for a bulk edit shouldn't mount thousands of covers.
  const [visibleCount, setVisibleCount] = useState(30);
  const shown = plays.slice(0, visibleCount);
  const [selected, setSelected] = useState(new Set<string>());
  const [editing, setEditing] = useState<{ mode: EditMode; selected: LibraryPlay[] }>();
  const [notice, setNotice] = useState("");
  const [selecting, setSelecting] = useState(false);
  const cancel = useRef(false);
  useEffect(
    () => () => {
      cancel.current = true;
    },
    [],
  );
  const editable = plays.filter((play): play is LibraryPlay => isEditablePlay(play, did) && !syncing.has(play.uri));
  const picked = editable.filter((play) => selected.has(play.rkey));
  const visibleKeys = shown.flatMap((play) => isEditablePlay(play, did) && !syncing.has(play.uri) ? [play.rkey] : []);
  const all = !!visibleKeys.length && visibleKeys.every((key) => selected.has(key));
  const open = (mode: EditMode) => setEditing({ mode, selected: picked });

  const selectAll = async () => {
    if (!query.hasNextPage) {
      setSelected(new Set(editable.map((play) => play.rkey)));

      return;
    }

    cancel.current = false;
    setSelecting(true);
    setNotice("");

    try {
      let page;

      do {
        page = await query.fetchNextPage({ throwOnError: true });
      } while (page.hasNextPage && !cancel.current);

      if (!cancel.current) {
        const keys = page.data?.pages.flatMap((p) =>
          p.plays
            .filter((play): play is LibraryPlay => isEditablePlay(play, did) && inLibrary(play, filter) && !syncing.has(play.uri))
            .map((play) => play.rkey),
        );

        setSelected(new Set(keys));
      }
    } catch {
      setNotice("Couldn’t load every match. Your selection hasn’t changed.");
    } finally {
      setSelecting(false);
    }
  };

  if (query.isLoading) return <Loading />;

  if (query.isError && !query.data) return <ErrorNotice title="Your library didn’t load" onRetry={() => query.refetch()} />;

  return (
    <>
      <div className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-hair bg-glass px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex cursor-pointer items-center gap-3 font-bold">
            <input
              type="checkbox"
              className="size-4 accent-tint"
              disabled={!visibleKeys.length || selecting}
              checked={all}
              onChange={() => setSelected(all ? new Set() : new Set([...selected, ...visibleKeys]))}
            />
            {picked.length ? `${picked.length} selected` : "Select shown"}
          </label>
          {selecting ? (
            <button
              type="button"
              className="text-tint"
              onClick={() => {
                cancel.current = true;
              }}
            >
              Loading {plays.length} · Stop
            </button>
          ) : all && (query.hasNextPage || picked.length < editable.length) ? (
            <button type="button" className="font-bold text-tint" onClick={selectAll}>
              Select all matches
            </button>
          ) : null}
          {picked.length ? (
            <button type="button" className="text-ink-2 hover:underline" disabled={selecting} onClick={() => setSelected(new Set())}>
              Clear
            </button>
          ) : null}
          {!picked.length ? <span className="text-ink-2">{shown.length} shown</span> : null}
        </div>
        {picked.length ? (
          <ButtonRow className="gap-1">
            <Button label="Edit" icon={Pencil} size="sm" disabled={selecting} onClick={() => open("rename")} />
            <Button
              label="Link MusicBrainz"
              icon={Link2}
              size="sm"
              variant="secondary"
              disabled={selecting}
              onClick={() => open("link")}
            />
            <IconButton label="Delete selected" size={36} icon={Trash2} disabled={selecting} onClick={() => open("delete")} />
          </ButtonRow>
        ) : (
          <IconButton
            label="Refresh scrobbles"
            size={36}
            icon={RefreshCw}
            disabled={query.isFetching}
            onClick={() => query.refetch()}
          />
        )}
      </div>
      {notice ? (
        <p role="status" className="text-sm font-medium">
          {notice}
          {picked.length ? (
            <button
              type="button"
              className="ml-2 font-bold text-tint hover:underline"
              disabled={query.isFetching}
              onClick={() => query.refetch()}
            >
              Refresh scrobbles
            </button>
          ) : null}
        </p>
      ) : null}
      {!plays.length ? (
        <Notice
          title={filter.q || filter.linked ? "No matching scrobbles" : "Your library is empty"}
          body={
            filter.q || filter.linked
              ? "Try a different search or link filter."
              : "Add a song or album to start your listening history."
          }
        />
      ) : (
        <Glass className="divide-y divide-hair">
          {shown.map((play) => {
            const key = play.rkey;
            const isSyncing = syncing.has(play.uri ?? "");
            const canEdit = isEditablePlay(play, did) && !isSyncing;
            const checked = canEdit && selected.has(play.rkey);
            const artists = displayArtists(play);
            const listen = listenHref(play.authorDid, key);
            const track = musicTrackHref(artists, play.releaseName, play.trackName, play.uri);

            const album =
              play.releaseName && play.releaseMbId ? musicAlbumHref(artists, play.releaseName, play.releaseMbId) : undefined;

            return (
              <div
                key={play.uri}
                className={cn("flex items-center gap-3 px-4 py-3 transition-colors", checked ? "bg-tint-soft" : "hover:bg-ground")}
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 cursor-pointer accent-tint"
                  disabled={!canEdit || selecting}
                  aria-label={`Select ${play.trackName} by ${artists} · ${listenedAt(play.playedTime)}`}
                  checked={checked}
                  onChange={() => {
                    if (!key) return;
                    const next = new Set(selected);

                    if (checked) next.delete(key);
                    else next.add(key);
                    setSelected(next);
                  }}
                />
                <Cover releaseMbId={play.releaseMbId} label={play.releaseName ?? play.trackName} size={46} radius={8} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <A href={isSyncing && listen ? listen : track} className="truncate font-bold hover:text-tint">
                    {play.trackName}
                  </A>
                  <span className="truncate text-sm text-ink-2">
                    {artists}
                    <span className="md:hidden">{play.releaseName && ` · ${play.releaseName}`}</span>
                  </span>
                  <span className="text-xs text-ink-2 sm:hidden">{listenedAt(play.playedTime)}</span>
                </div>
                <div className="hidden w-[24%] truncate text-sm text-ink-2 md:block">
                  {album ? (
                    <A href={album} className="hover:underline">
                      {play.releaseName}
                    </A>
                  ) : (
                    play.releaseName
                  )}
                </div>
                <div className="shrink-0 text-xs font-semibold text-ink-2 sm:w-20">
                  {isSyncing ? (
                    "Syncing"
                  ) : play.recordingMbId ? (
                    <a
                      href={`https://musicbrainz.org/recording/${encodeURIComponent(play.recordingMbId.replace(/^mbid:/, ""))}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 text-tint hover:underline"
                      aria-label="Linked on MusicBrainz"
                    >
                      <Link2 size={16} />
                      <span className="hidden sm:inline">Linked</span>
                    </a>
                  ) : (
                    "Unlinked"
                  )}
                </div>
                {listen ? (
                  <A
                    href={listen}
                    aria-label={`View or edit ${play.trackName}`}
                    className="flex items-center justify-end gap-2 text-[13px] text-ink-2 hover:text-tint sm:w-44"
                  >
                    <span className="hidden sm:block">{listenedAt(play.playedTime)}</span>
                    <ChevronRight size={16} />
                  </A>
                ) : null}
              </div>
            );
          })}
        </Glass>
      )}
      {query.isError ? <ErrorNotice title="Some scrobbles didn’t load" onRetry={() => query.refetch()} /> : null}
      {(query.hasNextPage || shown.length < plays.length) && !selecting ? (
        <Button
          className="self-center"
          label="Load more"
          variant="secondary"
          loading={query.isFetchingNextPage}
          onClick={() => {
            setVisibleCount((n) => n + 30);

            if (shown.length === plays.length && query.hasNextPage) void query.fetchNextPage();
          }}
        />
      ) : null}
      {editing ? (
        <EditSelection
          did={did}
          mode={editing.mode}
          selected={editing.selected}
          onDone={(completed, result) => {
            setEditing(undefined);
            setSelected(new Set([...selected].filter((key) => !completed.has(key))));

            if (result) setNotice(result);
          }}
        />
      ) : null}
    </>
  );
}
